// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: GESTIÓN INTERNA DE USUARIOS (EXCLUSIVO ROL ADMIN — P0 TRAMO A.1)
// ============================================================================

import React, { useState } from 'react';
import { KeyRound, Pencil, Plus, Search, ShieldAlert, ShieldCheck, UserCog, X } from 'lucide-react';
import { academicCatalogReader } from '../../../layer2_business/catalogReadContracts';
import { careerCatalogService } from '../../../layer2_business/careerCatalogService';
import {
  canRoleAccessUserManagement,
  userManagementService,
  type ManagedUserDirectoryItem,
  type ProvisionableRole,
  type UpdateUserAccountInput,
} from '../../../layer2_business/userManagementService';
import type {
  AuthSession,
  CareerUPIICSA,
  LanguageCategory,
  TurnoType,
  UserRole,
} from '../../../types';
import {
  ConfirmModal,
  EmptyState,
  InlineNotice,
  SectionHeader,
  StatusBadge,
} from '../teacher/teacherUi';

const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Administrador',
  COORDINADOR: 'Coordinador',
  ADMINISTRATIVO: 'Administrativo',
  DOCENTE: 'Docente',
  ALUMNO: 'Alumno',
};

const ROLE_BADGE_TONE: Record<UserRole, 'info' | 'warning' | 'success' | 'neutral'> = {
  ADMIN: 'warning',
  COORDINADOR: 'info',
  ADMINISTRATIVO: 'info',
  DOCENTE: 'success',
  ALUMNO: 'neutral',
};

interface CreateFormState {
  rol: ProvisionableRole;
  nombre: string;
  correo: string;
  password: string;
  confirmPassword: string;
  especialidad: string;
  idiomaDocente: LanguageCategory;
}

const INITIAL_CREATE_FORM: CreateFormState = {
  rol: 'COORDINADOR',
  nombre: '',
  correo: '',
  password: '',
  confirmPassword: '',
  especialidad: '',
  idiomaDocente: 'Inglés',
};

const EDIT_TURNOS: readonly TurnoType[] = ['Matutino', 'Vespertino', 'Sabatino', 'Mixto'];

interface EditFormState {
  nombre: string;
  correo: string;
  telefono: string;
  rfc: string;
  cargo: string;
  area: string;
  especialidad: string;
  certificaciones: string;
  idiomas: LanguageCategory[];
  semblanza: string;
  carrera: CareerUPIICSA;
  unidadAcademica: string;
  semestre: string;
  turno: TurnoType;
}

function buildEditFormState(acc: ManagedUserDirectoryItem): EditFormState {
  return {
    nombre: acc.nombre || '',
    correo: acc.correo || '',
    telefono: acc.telefono || '',
    rfc: acc.rfc || '',
    cargo: acc.cargo || '',
    area: acc.area || '',
    especialidad: acc.especialidad || '',
    certificaciones: acc.certificaciones || '',
    idiomas: acc.idiomas && acc.idiomas.length > 0 ? [...acc.idiomas] : ['Inglés'],
    semblanza: acc.semblanza || '',
    carrera: acc.carrera || 'Licenciatura en Ciencias de la Informática',
    unidadAcademica: acc.unidadAcademica || '',
    semestre: acc.semestre !== undefined ? String(acc.semestre) : '1',
    turno: acc.turno || 'Matutino',
  };
}

export const CoordinationUserManagementView: React.FC<{
  session: AuthSession;
  version: number;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ session, version, onSuccess, onError }) => {
  void version;
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<UserRole | 'TODOS'>('TODOS');
  const [statusFilter, setStatusFilter] = useState<'TODOS' | 'ACTIVO' | 'INACTIVO'>('TODOS');

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createForm, setCreateForm] = useState<CreateFormState>(INITIAL_CREATE_FORM);

  const [toggleTarget, setToggleTarget] = useState<{
    account: ManagedUserDirectoryItem;
    nextActive: boolean;
  } | null>(null);

  const [resetTarget, setResetTarget] = useState<ManagedUserDirectoryItem | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [resetLocalError, setResetLocalError] = useState<string | null>(null);

  const [editTarget, setEditTarget] = useState<ManagedUserDirectoryItem | null>(null);
  const [editForm, setEditForm] = useState<EditFormState | null>(null);
  const [editLocalError, setEditLocalError] = useState<string | null>(null);
  const [confirmEditPending, setConfirmEditPending] = useState(false);

  // Guarda fail-closed: exclusivamente ADMIN puede visualizar o gestionar cuentas
  if (!session.isAuthenticated || !session.user || !canRoleAccessUserManagement(session.user.rol)) {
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
          Acceso restringido — Gestión de usuarios
        </h3>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.88rem', maxWidth: '520px' }}>
          Esta sección interna está reservada exclusivamente para el rol <strong>ADMIN</strong>.
          El personal de coordinación solo puede registrar docentes desde el módulo <em>Docentes</em>.
        </p>
      </div>
    );
  }

  const allRes = userManagementService.listAccounts();
  const filteredRes = userManagementService.listAccounts({
    role: roleFilter,
    status: statusFilter,
    search,
  });
  const eventsRes = userManagementService.listUserManagementEvents(20);

  if (!allRes.ok || !filteredRes.ok) {
    return (
      <InlineNotice
        type="error"
        text={!allRes.ok ? allRes.error : !filteredRes.ok ? filteredRes.error : 'Error al cargar cuentas.'}
      />
    );
  }

  const allAccounts = allRes.data;
  const rows = filteredRes.data;
  const auditEvents = eventsRes.ok ? eventsRes.data : [];
  const activeLanguages = academicCatalogReader.getActiveLanguages().map((l) => l.nombre);

  const countByRole = (rol: UserRole) => allAccounts.filter((a) => a.rol === rol).length;
  const activeAdminsCount = allAccounts.filter((a) => a.rol === 'ADMIN' && a.activo).length;

  const clearCreateForm = () => {
    setCreateForm({
      ...INITIAL_CREATE_FORM,
      idiomaDocente: (activeLanguages[0] as LanguageCategory) || 'Inglés',
    });
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = userManagementService.createUserAccount({
      rol: createForm.rol,
      nombre: createForm.nombre,
      correo: createForm.correo,
      password: createForm.password,
      confirmPassword: createForm.confirmPassword,
      especialidad: createForm.rol === 'DOCENTE' ? createForm.especialidad : undefined,
      idiomas: createForm.rol === 'DOCENTE' ? [createForm.idiomaDocente] : undefined,
    });

    // Limpiar siempre las contraseñas en memoria UI tras el envío
    setCreateForm((prev) => ({ ...prev, password: '', confirmPassword: '' }));

    if (!res.ok) {
      onError(res.error);
      return;
    }

    clearCreateForm();
    setShowCreateForm(false);
    onSuccess(res.message);
  };

  const handleConfirmToggle = () => {
    if (!toggleTarget) return;
    const { account, nextActive } = toggleTarget;
    setToggleTarget(null);
    const res = userManagementService.setAccountActive(account.accountKey, nextActive);
    if (!res.ok) {
      onError(res.error);
      return;
    }
    onSuccess(res.message);
  };

  const handleCloseResetModal = () => {
    setResetTarget(null);
    setResetPassword('');
    setResetConfirmPassword('');
    setResetLocalError(null);
  };

  const handleResetSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetLocalError(null);

    const res = userManagementService.resetAccountCredential(
      resetTarget.accountKey,
      resetPassword,
      resetConfirmPassword
    );
    setResetPassword('');
    setResetConfirmPassword('');

    if (!res.ok) {
      setResetLocalError(res.error);
      return;
    }

    setResetTarget(null);
    onSuccess(res.message);
  };

  const openEditModal = (account: ManagedUserDirectoryItem) => {
    setEditTarget(account);
    setEditForm(buildEditFormState(account));
    setEditLocalError(null);
    setConfirmEditPending(false);
  };

  const handleCloseEditModal = () => {
    setEditTarget(null);
    setEditForm(null);
    setEditLocalError(null);
    setConfirmEditPending(false);
  };

  const toggleEditTeacherLanguage = (lang: LanguageCategory) => {
    setEditForm((prev) => {
      if (!prev) return prev;
      const exists = prev.idiomas.includes(lang);
      return {
        ...prev,
        idiomas: exists
          ? prev.idiomas.filter((l) => l !== lang)
          : [...prev.idiomas, lang],
      };
    });
  };

  const buildUpdatePayload = (): UpdateUserAccountInput | null => {
    if (!editTarget || !editForm) return null;
    if (editTarget.rol === 'DOCENTE') {
      return {
        nombre: editForm.nombre,
        correo: editForm.correo,
        telefono: editForm.telefono,
        especialidad: editForm.especialidad,
        certificaciones: editForm.certificaciones,
        idiomas: editForm.idiomas,
        semblanza: editForm.semblanza,
      };
    }
    if (editTarget.rol === 'ALUMNO') {
      const parsedSem = Number.parseInt(editForm.semestre, 10);
      return {
        nombre: editForm.nombre,
        correo: editForm.correo,
        telefono: editForm.telefono,
        rfc: editForm.rfc,
        carrera: editForm.carrera,
        unidadAcademica: editForm.unidadAcademica,
        semestre: Number.isFinite(parsedSem) ? parsedSem : undefined,
        turno: editForm.turno,
      };
    }
    return {
      nombre: editForm.nombre,
      correo: editForm.correo,
      telefono: editForm.telefono,
      rfc: editForm.rfc,
      cargo: editForm.cargo,
      area: editForm.area,
    };
  };

  const handleEditFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || !editForm) return;
    setEditLocalError(null);

    if (editForm.nombre.trim().length < 3) {
      setEditLocalError('Ingresa un nombre completo válido (mínimo 3 caracteres).');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(editForm.correo.trim().toLowerCase())) {
      setEditLocalError('Ingresa un correo electrónico válido.');
      return;
    }
    if (editTarget.rol === 'DOCENTE' && editForm.idiomas.length === 0) {
      setEditLocalError('El docente debe conservar al menos un idioma asignado.');
      return;
    }

    setConfirmEditPending(true);
  };

  const handleConfirmEditSave = () => {
    if (!editTarget) return;
    const payload = buildUpdatePayload();
    if (!payload) return;

    setConfirmEditPending(false);
    const res = userManagementService.updateUserAccount(editTarget.accountKey, payload);
    if (!res.ok) {
      setEditLocalError(res.error);
      onError(res.error);
      return;
    }

    handleCloseEditModal();
    onSuccess(res.message);
  };

  const editableTeacherLanguages = editForm
    ? Array.from(new Set([...(activeLanguages.length > 0 ? activeLanguages : ['Inglés']), ...editForm.idiomas]))
    : activeLanguages;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Gestión de usuarios"
        subtitle="Aprovisionamiento controlado de cuentas privilegiadas, docentes, activación/inactivación y restablecimiento local de credenciales (DEMO_ISOLATED)"
        action={
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              clearCreateForm();
              setShowCreateForm((prev) => !prev);
            }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
          >
            {showCreateForm ? <X size={15} /> : <Plus size={15} />}
            {showCreateForm ? 'Cerrar formulario' : 'Nueva cuenta institucional'}
          </button>
        }
      />

      {/* Aviso de alcance local demostrativo */}
      <div
        style={{
          padding: '0.75rem 1rem',
          borderRadius: '8px',
          border: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-main)',
          fontSize: '0.82rem',
          color: 'var(--text-secondary)',
          display: 'flex',
          alignItems: 'flex-start',
          gap: '0.6rem',
        }}
      >
        <ShieldCheck size={17} color="var(--portal-icon-color)" style={{ flexShrink: 0, marginTop: '2px' }} />
        <div>
          <strong>Alcance local controlado (DEMO_ISOLATED):</strong> las credenciales se almacenan únicamente
          como hash SHA-256 con sal individual en el navegador y nunca en texto plano. Este módulo demuestra
          el gobierno de cuentas antes de su transición a Supabase Auth + <code>celex_user_roles</code> + RLS en servidor.
        </div>
      </div>

      {/* KPIs distribuidos uniformemente (6 columnas en escritorio, 3×2 en tablet, 2×3 en móvil) */}
      <div className="user-mgmt-kpi-grid">
        {[
          { label: 'Total cuentas', value: allAccounts.length },
          { label: 'Admins activos', value: activeAdminsCount },
          { label: 'Coordinadores', value: countByRole('COORDINADOR') },
          { label: 'Administrativos', value: countByRole('ADMINISTRATIVO') },
          { label: 'Docentes', value: countByRole('DOCENTE') },
          { label: 'Alumnos', value: countByRole('ALUMNO') },
        ].map((kpi) => (
          <div key={kpi.label} className="user-mgmt-kpi-card">
            <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', fontWeight: 600 }}>
              {kpi.label}
            </div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--header-title-color)' }}>
              {kpi.value}
            </div>
          </div>
        ))}
      </div>

      {/* Formulario de alta controlada */}
      {showCreateForm && (
        <form
          onSubmit={handleCreateSubmit}
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1.15rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.9rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <UserCog size={18} color="var(--portal-icon-color)" />
            <h4 style={{ margin: 0, fontSize: '0.98rem', color: 'var(--header-title-color)' }}>
              Alta controlada de cuenta institucional o docente
            </h4>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: '0.75rem',
            }}
          >
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="um-role">Rol autorizado *</label>
              <select
                id="um-role"
                className="form-control"
                value={createForm.rol}
                onChange={(e) =>
                  setCreateForm((prev) => ({ ...prev, rol: e.target.value as ProvisionableRole }))
                }
              >
                <option value="COORDINADOR">Coordinador CELEX</option>
                <option value="ADMINISTRATIVO">Personal Administrativo (Ventanilla)</option>
                <option value="ADMIN">Administrador autorizado (ADMIN)</option>
                <option value="DOCENTE">Docente de lenguas</option>
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="um-name">Nombre completo *</label>
              <input
                id="um-name"
                type="text"
                className="form-control"
                required
                placeholder="Ej. Lic. Elena Ramírez Soto"
                value={createForm.nombre}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, nombre: e.target.value }))}
              />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="um-email">Correo electrónico *</label>
              <input
                id="um-email"
                type="email"
                className="form-control"
                required
                placeholder="nombre.apellido@ipn.mx"
                value={createForm.correo}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, correo: e.target.value }))}
              />
            </div>

            {createForm.rol === 'DOCENTE' && (
              <>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="um-lang">Idioma principal</label>
                  <select
                    id="um-lang"
                    className="form-control"
                    value={createForm.idiomaDocente}
                    onChange={(e) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        idiomaDocente: e.target.value as LanguageCategory,
                      }))
                    }
                  >
                    {(activeLanguages.length > 0 ? activeLanguages : ['Inglés']).map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="um-spec">Especialidad docente</label>
                  <input
                    id="um-spec"
                    type="text"
                    className="form-control"
                    placeholder="Ej. Enseñanza de Inglés Académico"
                    value={createForm.especialidad}
                    onChange={(e) =>
                      setCreateForm((prev) => ({ ...prev, especialidad: e.target.value }))
                    }
                  />
                </div>
              </>
            )}

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="um-pass">
                Contraseña individual inicial (mín. 8 caracteres) *
              </label>
              <input
                id="um-pass"
                type="password"
                className="form-control"
                required
                minLength={8}
                autoComplete="new-password"
                placeholder="Contraseña privada única"
                value={createForm.password}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, password: e.target.value }))}
              />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="um-pass-confirm">Confirmar contraseña *</label>
              <input
                id="um-pass-confirm"
                type="password"
                className="form-control"
                required
                minLength={8}
                autoComplete="new-password"
                placeholder="Repite la contraseña"
                value={createForm.confirmPassword}
                onChange={(e) =>
                  setCreateForm((prev) => ({ ...prev, confirmPassword: e.target.value }))
                }
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                clearCreateForm();
                setShowCreateForm(false);
              }}
            >
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary btn-sm">
              Crear cuenta controlada
            </button>
          </div>
        </form>
      )}

      {/* Filtros de consulta */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '0.9rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          gap: '0.65rem',
          alignItems: 'center',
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
            placeholder="Buscar por nombre, correo o boleta..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ paddingLeft: '2rem' }}
          />
        </div>

        <select
          className="form-control"
          aria-label="Filtrar por rol"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value as UserRole | 'TODOS')}
        >
          <option value="TODOS">Todos los roles</option>
          <option value="ADMIN">Administrador (ADMIN)</option>
          <option value="COORDINADOR">Coordinador</option>
          <option value="ADMINISTRATIVO">Administrativo</option>
          <option value="DOCENTE">Docente</option>
          <option value="ALUMNO">Alumno</option>
        </select>

        <select
          className="form-control"
          aria-label="Filtrar por estado"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'TODOS' | 'ACTIVO' | 'INACTIVO')}
        >
          <option value="TODOS">Todos los estados</option>
          <option value="ACTIVO">Solo activas</option>
          <option value="INACTIVO">Solo inactivas</option>
        </select>
      </div>

      {/* Tabla de cuentas */}
      {rows.length === 0 ? (
        <EmptyState
          title="Sin cuentas coincidentes"
          description="Ajusta los filtros de búsqueda, rol o estado para consultar las cuentas registradas."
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
                <th>Nombre</th>
                <th>Identificador / Correo</th>
                <th>Rol</th>
                <th>Estado</th>
                <th>Credencial local</th>
                <th style={{ textAlign: 'right' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((acc) => {
                const cannotInactivate = acc.activo && acc.isLastActiveAdmin;
                return (
                  <tr key={acc.accountKey}>
                    <td style={{ fontWeight: 600 }}>
                      <div>{acc.nombre}</div>
                      {(acc.cargo || acc.especialidad) && (
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', fontWeight: 400 }}>
                          {acc.cargo || acc.especialidad}
                        </div>
                      )}
                    </td>
                    <td>
                      <div>{acc.identificadorPrincipal}</div>
                      {acc.correo !== acc.identificadorPrincipal && (
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                          {acc.correo}
                        </div>
                      )}
                    </td>
                    <td>
                      <StatusBadge
                        label={ROLE_LABELS[acc.rol]}
                        tone={ROLE_BADGE_TONE[acc.rol]}
                      />
                    </td>
                    <td>
                      <StatusBadge
                        label={acc.activo ? 'ACTIVA' : 'INACTIVA'}
                        tone={acc.activo ? 'success' : 'danger'}
                      />
                    </td>
                    <td>
                      <StatusBadge
                        label={acc.hasConfiguredPassword ? 'Configurada' : 'Sin configurar'}
                        tone={acc.hasConfiguredPassword ? 'info' : 'neutral'}
                      />
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: '0.4rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openEditModal(acc)}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.76rem' }}
                        >
                          <Pencil size={13} />
                          Editar
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setResetTarget(acc);
                            setResetPassword('');
                            setResetConfirmPassword('');
                            setResetLocalError(null);
                          }}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.76rem' }}
                        >
                          <KeyRound size={13} />
                          Restablecer clave
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={cannotInactivate}
                          title={
                            cannotInactivate
                              ? 'Protección activa: no es posible inactivar al último administrador activo.'
                              : acc.activo
                              ? 'Inactivar acceso de la cuenta'
                              : 'Reactivar acceso de la cuenta'
                          }
                          onClick={() =>
                            setToggleTarget({ account: acc, nextActive: !acc.activo })
                          }
                          style={{
                            fontSize: '0.76rem',
                            opacity: cannotInactivate ? 0.55 : 1,
                            cursor: cannotInactivate ? 'not-allowed' : 'pointer',
                          }}
                        >
                          {acc.activo ? 'Inactivar' : 'Activar'}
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

      {/* Bitácora de eventos de administración de usuarios */}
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
        <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--header-title-color)' }}>
          Bitácora de eventos de administración de usuarios ({auditEvents.length})
        </h4>
        {auditEvents.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            Aún no se registran eventos de administración de usuarios en esta sesión local.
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
                            : ev.nivelSeguridad === 'CRITICAL'
                            ? 'danger'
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

      {/* Confirmación de activación / inactivación */}
      {toggleTarget && (
        <ConfirmModal
          isOpen={true}
          title={
            toggleTarget.nextActive
              ? `Activar cuenta (${toggleTarget.account.rol})`
              : `Inactivar cuenta (${toggleTarget.account.rol})`
          }
          message={
            toggleTarget.nextActive
              ? `¿Confirmas reactivar el acceso de ${toggleTarget.account.nombre} (${toggleTarget.account.identificadorPrincipal})?`
              : `¿Confirmas inactivar el acceso de ${toggleTarget.account.nombre} (${toggleTarget.account.identificadorPrincipal})? La cuenta no podrá iniciar sesión hasta ser reactivada; su historial académico y registros permanecerán intactos.`
          }
          confirmLabel={toggleTarget.nextActive ? 'Activar cuenta' : 'Inactivar cuenta'}
          onCancel={() => setToggleTarget(null)}
          onConfirm={handleConfirmToggle}
        />
      )}

      {/* Modal de edición controlada de usuario existente (exclusivo ADMIN) */}
      {editTarget && editForm && (
        <div
          className="modal-overlay"
          onClick={handleCloseEditModal}
          style={{ zIndex: 1000 }}
        >
          <div
            className="modal-content"
            style={{ maxWidth: '620px', maxHeight: '90vh', overflowY: 'auto', padding: '1.25rem' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Pencil size={18} color="var(--portal-icon-color)" />
                <h4 style={{ margin: 0, color: 'var(--header-title-color)' }}>
                  Editar usuario
                </h4>
              </div>
              <button
                type="button"
                onClick={handleCloseEditModal}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
                aria-label="Cerrar edición de usuario"
              >
                <X size={18} />
              </button>
            </div>

            <div
              style={{
                padding: '0.65rem 0.85rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-main)',
                fontSize: '0.8rem',
                color: 'var(--text-secondary)',
                marginBottom: '0.85rem',
                display: 'flex',
                flexWrap: 'wrap',
                gap: '0.5rem',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <span>
                <strong>Rol asignado:</strong> {ROLE_LABELS[editTarget.rol]}
                {editTarget.boleta ? ` · Boleta: ${editTarget.boleta}` : ''}
              </span>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                Se conservan ID interno, rol, credencial, estado e historial.
              </span>
            </div>

            {editLocalError && (
              <div style={{ marginBottom: '0.75rem' }}>
                <InlineNotice type="error" text={editLocalError} />
              </div>
            )}

            <form
              onSubmit={handleEditFormSubmit}
              style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}
            >
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: '0.75rem',
                }}
              >
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="um-edit-name">
                    Nombre completo *
                  </label>
                  <input
                    id="um-edit-name"
                    type="text"
                    className="form-control"
                    required
                    value={editForm.nombre}
                    onChange={(e) => setEditForm({ ...editForm, nombre: e.target.value })}
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="um-edit-email">
                    Correo electrónico *
                  </label>
                  <input
                    id="um-edit-email"
                    type="email"
                    className="form-control"
                    required
                    value={editForm.correo}
                    onChange={(e) => setEditForm({ ...editForm, correo: e.target.value })}
                  />
                  {editForm.correo.trim().toLowerCase() !== editTarget.correo.toLowerCase() && (
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                      La credencial vigente quedará vinculada automáticamente al nuevo correo.
                    </div>
                  )}
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="um-edit-phone">
                    Teléfono {editTarget.rol === 'DOCENTE' || editTarget.rol === 'ALUMNO' ? '*' : '(opcional)'}
                  </label>
                  <input
                    id="um-edit-phone"
                    type="tel"
                    className="form-control"
                    required={editTarget.rol === 'DOCENTE' || editTarget.rol === 'ALUMNO'}
                    placeholder="10 dígitos (ej. 5556242000)"
                    value={editForm.telefono}
                    onChange={(e) => setEditForm({ ...editForm, telefono: e.target.value })}
                  />
                </div>

                {(editTarget.rol === 'ALUMNO' ||
                  editTarget.rol === 'ADMIN' ||
                  editTarget.rol === 'COORDINADOR' ||
                  editTarget.rol === 'ADMINISTRATIVO') && (
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" htmlFor="um-edit-rfc">
                      RFC {editTarget.rol === 'ALUMNO' ? '*' : '(opcional)'}
                    </label>
                    <input
                      id="um-edit-rfc"
                      type="text"
                      className="form-control"
                      required={editTarget.rol === 'ALUMNO'}
                      maxLength={13}
                      placeholder="13 caracteres (ej. HERA030415XX8)"
                      value={editForm.rfc}
                      onChange={(e) =>
                        setEditForm({ ...editForm, rfc: e.target.value.toUpperCase() })
                      }
                    />
                  </div>
                )}

                {/* Campos institucionales para personal ADMIN / COORDINADOR / ADMINISTRATIVO */}
                {(editTarget.rol === 'ADMIN' ||
                  editTarget.rol === 'COORDINADOR' ||
                  editTarget.rol === 'ADMINISTRATIVO') && (
                  <>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="um-edit-cargo">
                        Cargo institucional
                      </label>
                      <input
                        id="um-edit-cargo"
                        type="text"
                        className="form-control"
                        placeholder="Ej. Coordinador General CELEX"
                        value={editForm.cargo}
                        onChange={(e) => setEditForm({ ...editForm, cargo: e.target.value })}
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="um-edit-area">
                        Área / Adscripción
                      </label>
                      <input
                        id="um-edit-area"
                        type="text"
                        className="form-control"
                        placeholder="Ej. Control Escolar CELEX · UPIICSA"
                        value={editForm.area}
                        onChange={(e) => setEditForm({ ...editForm, area: e.target.value })}
                      />
                    </div>
                  </>
                )}

                {/* Campos académicos para DOCENTE */}
                {editTarget.rol === 'DOCENTE' && (
                  <>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="um-edit-spec">
                        Especialidad docente *
                      </label>
                      <input
                        id="um-edit-spec"
                        type="text"
                        className="form-control"
                        required
                        value={editForm.especialidad}
                        onChange={(e) => setEditForm({ ...editForm, especialidad: e.target.value })}
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="um-edit-cert">
                        Certificaciones
                      </label>
                      <input
                        id="um-edit-cert"
                        type="text"
                        className="form-control"
                        value={editForm.certificaciones}
                        onChange={(e) =>
                          setEditForm({ ...editForm, certificaciones: e.target.value })
                        }
                      />
                    </div>
                  </>
                )}

                {/* Campos institucionales para ALUMNO */}
                {editTarget.rol === 'ALUMNO' && (
                  <>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="um-edit-career">
                        Carrera / Programa
                      </label>
                      <select
                        id="um-edit-career"
                        className="form-control"
                        value={editForm.carrera}
                        onChange={(e) =>
                          setEditForm({ ...editForm, carrera: e.target.value as CareerUPIICSA })
                        }
                      >
                        {careerCatalogService
                          .getSelectableCareersForEdit(
                            editForm.carrera,
                            editTarget.tipoAspirante === 'EXTERNO'
                          )
                          .map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="um-edit-unit">
                        Unidad académica / Institución
                      </label>
                      <input
                        id="um-edit-unit"
                        type="text"
                        className="form-control"
                        value={editForm.unidadAcademica}
                        onChange={(e) =>
                          setEditForm({ ...editForm, unidadAcademica: e.target.value })
                        }
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="um-edit-turno">
                        Turno
                      </label>
                      <select
                        id="um-edit-turno"
                        className="form-control"
                        value={editForm.turno}
                        onChange={(e) =>
                          setEditForm({ ...editForm, turno: e.target.value as TurnoType })
                        }
                      >
                        {EDIT_TURNOS.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    {editTarget.tipoAspirante === 'INTERNO_IPN' && (
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="form-label" htmlFor="um-edit-sem">
                          Semestre
                        </label>
                        <input
                          id="um-edit-sem"
                          type="number"
                          min={1}
                          max={12}
                          className="form-control"
                          value={editForm.semestre}
                          onChange={(e) => setEditForm({ ...editForm, semestre: e.target.value })}
                        />
                      </div>
                    )}
                  </>
                )}
              </div>

              {editTarget.rol === 'DOCENTE' && (
                <>
                  <div>
                    <span className="form-label" style={{ display: 'block', marginBottom: '0.35rem' }}>
                      Idiomas habilitados *
                    </span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                      {editableTeacherLanguages.map((lang) => (
                        <label
                          key={lang}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            fontSize: '0.8rem',
                            padding: '0.28rem 0.55rem',
                            borderRadius: '6px',
                            border: '1px solid var(--border-color)',
                            backgroundColor: 'var(--bg-main)',
                            cursor: 'pointer',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={editForm.idiomas.includes(lang)}
                            onChange={() => toggleEditTeacherLanguage(lang)}
                          />
                          {lang}
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" htmlFor="um-edit-bio">
                      Semblanza académica
                    </label>
                    <textarea
                      id="um-edit-bio"
                      rows={2}
                      className="form-control"
                      value={editForm.semblanza}
                      onChange={(e) => setEditForm({ ...editForm, semblanza: e.target.value })}
                    />
                  </div>
                </>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.25rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleCloseEditModal}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  Guardar cambios
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmación explícita antes de persistir cambios de edición */}
      {confirmEditPending && editTarget && editForm && (
        <ConfirmModal
          isOpen={true}
          title={`Confirmar edición (${ROLE_LABELS[editTarget.rol]})`}
          message={
            editForm.correo.trim().toLowerCase() !== editTarget.correo.toLowerCase()
              ? `¿Confirmas guardar los cambios para ${editForm.nombre.trim()}? El correo de acceso cambiará a ${editForm.correo.trim().toLowerCase()} preservando la credencial, identificador interno, rol, estado y relaciones académicas.`
              : `¿Confirmas guardar los cambios para ${editForm.nombre.trim()}? Se conservarán su identificador interno, rol, contraseña, estado y relaciones académicas.`
          }
          confirmLabel="Confirmar y guardar"
          onCancel={() => setConfirmEditPending(false)}
          onConfirm={handleConfirmEditSave}
        />
      )}

      {/* Modal de restablecimiento controlado de credencial local */}
      {resetTarget && (
        <div
          className="modal-overlay"
          onClick={handleCloseResetModal}
          style={{ zIndex: 1000 }}
        >
          <div
            className="modal-content"
            style={{ maxWidth: '460px', padding: '1.25rem' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <h4 style={{ margin: 0, color: 'var(--header-title-color)' }}>
                Restablecer credencial local
              </h4>
              <button
                type="button"
                onClick={handleCloseResetModal}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
                aria-label="Cerrar"
              >
                <X size={18} />
              </button>
            </div>
            <p style={{ margin: '0 0 0.85rem', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              Cuenta: <strong>{resetTarget.nombre}</strong> ({resetTarget.identificadorPrincipal} · {ROLE_LABELS[resetTarget.rol]}).
              La nueva contraseña se almacenará únicamente como hash SHA-256 con sal individual.
            </p>
            {resetLocalError && (
              <div style={{ marginBottom: '0.75rem' }}>
                <InlineNotice type="error" text={resetLocalError} />
              </div>
            )}
            <form onSubmit={handleResetSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label" htmlFor="um-reset-pw">
                  Nueva contraseña individual (mín. 8 caracteres) *
                </label>
                <input
                  id="um-reset-pw"
                  type="password"
                  className="form-control"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label" htmlFor="um-reset-confirm">
                  Confirmar nueva contraseña *
                </label>
                <input
                  id="um-reset-confirm"
                  type="password"
                  className="form-control"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={resetConfirmPassword}
                  onChange={(e) => setResetConfirmPassword(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.25rem' }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={handleCloseResetModal}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  Guardar nueva credencial
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
