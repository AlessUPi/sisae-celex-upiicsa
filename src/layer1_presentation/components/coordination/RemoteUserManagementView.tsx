// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: GESTIÓN CENTRALIZADA DE USUARIOS EN SUPABASE_AUTH (FASE P1.3B)
// ============================================================================
// - Exclusivo para rol ADMIN verificado por servidor en modo SUPABASE_AUTH.
// - Consume únicamente `remoteUserManagementService` (Capa 2 -> Edge Function
//   `admin-user-management`). Jamás lee `dbRepository` ni `localManagedAccountsStore`.
// - Preserva el diseño institucional, KPIs, filtros, formularios de alta/edición,
//   modales de confirmación, estados de carga/vacío/error y bitácora de auditoría.
// - Nunca simula operaciones exitosas si la Edge Function no está disponible.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  KeyRound,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCog,
  X,
} from 'lucide-react';
import { remoteCatalogService } from '../../../layer2_business/remoteCatalogService';
import {
  filterRemoteManagedUsers,
  isStaffRoleTransitionAllowed,
  remoteUserManagementService,
  type RemoteManagedUserItem,
  type RemoteUpdateUserInput,
  type RemoteUserAuditLogItem,
  type RemoteUserManagementService,
} from '../../../layer2_business/remoteUserManagementService';
import {
  formatStudentSemesterDisplay,
  formatStudentTurnoDisplay,
  getAvailableSemestersForCareer,
  GRADUATE_SEMESTER_OPTION_VALUE,
  SCHOOL_TURNOS_IPN,
  TURNO_NO_APLICA,
  validateStudentAcademicRegistration,
} from '../../../layer2_business/studentAcademicProfileRules';
import type { RemoteUnlinkedProfileCandidate } from '../../../layer3_data/remoteUserManagementRepository';
import type {
  AuthSession,
  CareerUPIICSA,
  LanguageCategory,
  TipoAspirante,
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

const LEGACY_EDIT_TURNOS: readonly TurnoType[] = ['Matutino', 'Vespertino', 'Sabatino', 'Mixto'];
const AVAILABLE_SEMESTERS_FALLBACK = getAvailableSemestersForCareer(null);

interface CreateRemoteFormState {
  rol: UserRole;
  nombre: string;
  correo: string;
  telefono: string;
  rfc: string;
  cargo: string;
  area: string;
  password: string;
  confirmPassword: string;
  especialidad: string;
  idiomaDocente: LanguageCategory;
  tipoAspirante: TipoAspirante;
  boleta: string;
  carrera: CareerUPIICSA;
  semestre: string;
  turno: TurnoType | '';
  linkExistingProfileId: string;
}

const INITIAL_CREATE_FORM: CreateRemoteFormState = {
  rol: 'COORDINADOR',
  nombre: '',
  correo: '',
  telefono: '',
  rfc: '',
  cargo: '',
  area: '',
  password: '',
  confirmPassword: '',
  especialidad: '',
  idiomaDocente: 'Inglés',
  tipoAspirante: 'INTERNO_IPN',
  boleta: '',
  carrera: 'Licenciatura en Ciencias de la Informática',
  semestre: '',
  turno: '',
  linkExistingProfileId: '',
};

interface EditRemoteFormState {
  nombre: string;
  correo: string;
  telefono: string;
  rfc: string;
  cargo: string;
  area: string;
  extension: string;
  horarioAtencion: string;
  especialidad: string;
  certificaciones: string;
  idiomas: LanguageCategory[];
  semblanza: string;
  carrera: CareerUPIICSA;
  semestre: string;
  turno: TurnoType | '';
  nextRole: UserRole;
  confirmRoleChange: boolean;
}

function buildEditState(acc: RemoteManagedUserItem): EditRemoteFormState {
  const isExternal = acc.tipoAspirante === 'EXTERNO';
  const isGraduate =
    !isExternal &&
    (acc.estadoAdministrativo === 'EGRESADO' ||
      ((acc.semestre === null || acc.semestre === undefined) && acc.turno === TURNO_NO_APLICA));
  return {
    nombre: acc.nombre || '',
    correo: acc.correo || '',
    telefono: acc.telefono || '',
    rfc: acc.rfc || '',
    cargo: acc.cargo || '',
    area: acc.area || '',
    extension: acc.extension || '',
    horarioAtencion: acc.horarioAtencion || '',
    especialidad: acc.especialidad || '',
    certificaciones: acc.certificaciones || '',
    idiomas: acc.idiomas && acc.idiomas.length > 0 ? [...acc.idiomas] : ['Inglés'],
    semblanza: acc.semblanza || '',
    carrera: acc.carrera || 'Licenciatura en Ciencias de la Informática',
    semestre: isExternal
      ? ''
      : isGraduate
      ? GRADUATE_SEMESTER_OPTION_VALUE
      : typeof acc.semestre === 'number'
      ? String(acc.semestre)
      : '',
    turno: isExternal || isGraduate ? TURNO_NO_APLICA : acc.turno || '',
    nextRole: acc.rol,
    confirmRoleChange: false,
  };
}

function formatDateShort(iso?: string): string {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Date(parsed).toLocaleString('es-MX', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface RemoteUserManagementViewProps {
  session: AuthSession;
  service?: RemoteUserManagementService;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

export const RemoteUserManagementView: React.FC<RemoteUserManagementViewProps> = ({
  session,
  service = remoteUserManagementService,
  onSuccess,
  onError,
}) => {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [allAccounts, setAllAccounts] = useState<RemoteManagedUserItem[]>([]);
  const [unlinkedProfiles, setUnlinkedProfiles] = useState<RemoteUnlinkedProfileCandidate[]>([]);
  const [auditEvents, setAuditEvents] = useState<RemoteUserAuditLogItem[]>([]);
  const [activeLanguages, setActiveLanguages] = useState<string[]>([]);
  const [activeCareers, setActiveCareers] = useState<string[]>([]);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<UserRole | 'TODOS'>('TODOS');
  const [statusFilter, setStatusFilter] = useState<'TODOS' | 'ACTIVO' | 'INACTIVO'>('TODOS');

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createForm, setCreateForm] = useState<CreateRemoteFormState>(INITIAL_CREATE_FORM);
  const [createLocalError, setCreateLocalError] = useState<string | null>(null);
  const [pendingLinkCandidate, setPendingLinkCandidate] =
    useState<RemoteUnlinkedProfileCandidate | null>(null);

  const [toggleTarget, setToggleTarget] = useState<{
    account: RemoteManagedUserItem;
    nextActive: boolean;
  } | null>(null);

  const [resetTarget, setResetTarget] = useState<RemoteManagedUserItem | null>(null);
  const [resetMode, setResetMode] = useState<'ADMIN_SET_PASSWORD' | 'USER_RECOVERY_LINK'>(
    'ADMIN_SET_PASSWORD'
  );
  const [resetPassword, setResetPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [resetLocalError, setResetLocalError] = useState<string | null>(null);

  const [editTarget, setEditTarget] = useState<RemoteManagedUserItem | null>(null);
  const [editForm, setEditForm] = useState<EditRemoteFormState | null>(null);
  const [editLocalError, setEditLocalError] = useState<string | null>(null);
  const [confirmEditPending, setConfirmEditPending] = useState(false);

  const isAuthorizedRemoteAdmin =
    session.isAuthenticated &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.user !== null &&
    session.user.rol === 'ADMIN';

  const loadDirectory = useCallback(async () => {
    if (!isAuthorizedRemoteAdmin) return;
    setLoading(true);
    setLoadError(null);
    const res = await service.listDirectory();
    if (!res.ok) {
      setLoadError(res.error);
      setLoading(false);
      return;
    }
    setAllAccounts(res.data.users);
    setUnlinkedProfiles(res.data.unlinkedProfiles);
    setAuditEvents(res.data.auditEvents);
    setActiveLanguages(res.data.activeLanguages);
    setActiveCareers(res.data.activeCareers);
    setLoading(false);
  }, [isAuthorizedRemoteAdmin, service]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  useEffect(() => {
    if (!isAuthorizedRemoteAdmin) return;
    return remoteCatalogService.subscribeCatalogChanges(() => {
      void loadDirectory();
    });
  }, [isAuthorizedRemoteAdmin, loadDirectory]);

  useEffect(() => {
    setCreateForm((prev) => {
      let nextCarrera = prev.carrera;
      let nextIdioma = prev.idiomaDocente;
      if (activeCareers.length > 0 && !activeCareers.includes(prev.carrera)) {
        nextCarrera = activeCareers[0] as CareerUPIICSA;
      } else if (activeCareers.length === 0 && prev.carrera !== '') {
        nextCarrera = '' as CareerUPIICSA;
      }
      if (activeLanguages.length > 0 && !activeLanguages.includes(prev.idiomaDocente)) {
        nextIdioma = activeLanguages[0] as LanguageCategory;
      } else if (activeLanguages.length === 0 && prev.idiomaDocente !== '') {
        nextIdioma = '' as LanguageCategory;
      }
      if (nextCarrera === prev.carrera && nextIdioma === prev.idiomaDocente) {
        return prev;
      }
      return { ...prev, carrera: nextCarrera, idiomaDocente: nextIdioma };
    });
  }, [activeCareers, activeLanguages]);

  const rows = useMemo(
    () =>
      filterRemoteManagedUsers(allAccounts, {
        role: roleFilter,
        status: statusFilter,
        search,
      }),
    [allAccounts, roleFilter, statusFilter, search]
  );

  // Guarda fail-closed: exclusivamente ADMIN en SUPABASE_AUTH
  if (!isAuthorizedRemoteAdmin) {
    return (
      <div
        role="alert"
        data-testid="remote-user-mgmt-denied"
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
          Acceso restringido — Gestión centralizada de usuarios
        </h3>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.88rem', maxWidth: '520px' }}>
          Esta sección está reservada exclusivamente al rol <strong>ADMIN</strong> verificado por
          Supabase Auth.
        </p>
      </div>
    );
  }

  const countByRole = (rol: UserRole) => allAccounts.filter((a) => a.rol === rol).length;
  const activeAdminsCount = allAccounts.filter((a) => a.rol === 'ADMIN' && a.activo).length;

  const linkableProfilesForCreateRole = unlinkedProfiles.filter(
    (p) =>
      (createForm.rol === 'DOCENTE' && p.profileType === 'DOCENTE') ||
      (createForm.rol === 'ALUMNO' && p.profileType === 'ALUMNO')
  );

  const clearCreateForm = () => {
    setCreateForm({
      ...INITIAL_CREATE_FORM,
      idiomaDocente: (activeLanguages[0] as LanguageCategory) || ('' as LanguageCategory),
      carrera: (activeCareers[0] as CareerUPIICSA) || ('' as CareerUPIICSA),
    });
    setCreateLocalError(null);
    setPendingLinkCandidate(null);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setCreateLocalError(null);
    setPendingLinkCandidate(null);
    setSubmitting(true);

    const isExternalCreate =
      createForm.rol === 'ALUMNO' && createForm.tipoAspirante === 'EXTERNO';
    const isGraduateCreate =
      createForm.rol === 'ALUMNO' &&
      !isExternalCreate &&
      createForm.semestre === GRADUATE_SEMESTER_OPTION_VALUE;
    const parsedSem =
      createForm.rol === 'ALUMNO' && !isExternalCreate && !isGraduateCreate && createForm.semestre !== ''
        ? Number.parseInt(createForm.semestre, 10)
        : null;

    const res = await service.createUser({
      rol: createForm.rol,
      nombre: createForm.nombre,
      correo: createForm.correo,
      password: createForm.password,
      confirmPassword: createForm.confirmPassword,
      telefono: createForm.telefono || undefined,
      rfc: createForm.rfc || undefined,
      cargo:
        createForm.rol === 'ADMIN' ||
        createForm.rol === 'COORDINADOR' ||
        createForm.rol === 'ADMINISTRATIVO'
          ? createForm.cargo || undefined
          : undefined,
      area:
        createForm.rol === 'ADMIN' ||
        createForm.rol === 'COORDINADOR' ||
        createForm.rol === 'ADMINISTRATIVO'
          ? createForm.area || undefined
          : undefined,
      especialidad: createForm.rol === 'DOCENTE' ? createForm.especialidad || undefined : undefined,
      idiomas: createForm.rol === 'DOCENTE' ? [createForm.idiomaDocente] : undefined,
      tipoAspirante: createForm.rol === 'ALUMNO' ? createForm.tipoAspirante : undefined,
      boleta:
        createForm.rol === 'ALUMNO' && createForm.tipoAspirante === 'INTERNO_IPN'
          ? createForm.boleta
          : undefined,
      carrera: createForm.rol === 'ALUMNO' ? createForm.carrera : undefined,
      semestre:
        createForm.rol === 'ALUMNO'
          ? isExternalCreate || isGraduateCreate
            ? null
            : Number.isInteger(parsedSem)
            ? parsedSem
            : null
          : undefined,
      turno:
        createForm.rol === 'ALUMNO'
          ? isExternalCreate || isGraduateCreate
            ? TURNO_NO_APLICA
            : createForm.turno
          : undefined,
      esEgresado: createForm.rol === 'ALUMNO' ? isGraduateCreate : undefined,
      linkExistingProfileId: createForm.linkExistingProfileId || undefined,
    });

    // Limpiar siempre contraseñas en memoria UI tras el envío
    setCreateForm((prev) => ({ ...prev, password: '', confirmPassword: '' }));
    setSubmitting(false);

    if (!res.ok) {
      setCreateLocalError(res.error);
      if (res.code === 'LINK_CONFIRMATION_REQUIRED' && res.candidate) {
        setPendingLinkCandidate(res.candidate);
      }
      onError(res.error);
      return;
    }

    clearCreateForm();
    setShowCreateForm(false);
    onSuccess(res.message || 'Cuenta creada correctamente en Supabase Auth.');
    await loadDirectory();
  };

  const handleConfirmToggle = async () => {
    if (!toggleTarget || submitting) return;
    const { account, nextActive } = toggleTarget;
    setToggleTarget(null);
    setSubmitting(true);
    const res = await service.setUserActive(account.authUserId, nextActive);
    setSubmitting(false);

    if (!res.ok) {
      onError(res.error);
      return;
    }
    onSuccess(
      res.message ||
        (nextActive ? 'Cuenta reactivada correctamente.' : 'Cuenta desactivada correctamente.')
    );
    await loadDirectory();
  };

  const handleCloseResetModal = () => {
    setResetTarget(null);
    setResetMode('ADMIN_SET_PASSWORD');
    setResetPassword('');
    setResetConfirmPassword('');
    setResetLocalError(null);
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || submitting) return;
    setResetLocalError(null);
    setSubmitting(true);

    const res =
      resetMode === 'ADMIN_SET_PASSWORD'
        ? await service.resetUserPassword(resetTarget.authUserId, {
            mode: 'ADMIN_SET_PASSWORD',
            newPassword: resetPassword,
            confirmPassword: resetConfirmPassword,
          })
        : await service.resetUserPassword(resetTarget.authUserId, {
            mode: 'USER_RECOVERY_LINK',
          });

    setResetPassword('');
    setResetConfirmPassword('');
    setSubmitting(false);

    if (!res.ok) {
      setResetLocalError(res.error);
      return;
    }

    handleCloseResetModal();
    onSuccess(res.message || 'Procedimiento de restablecimiento completado.');
    await loadDirectory();
  };

  const openEditModal = (account: RemoteManagedUserItem) => {
    setEditTarget(account);
    setEditForm(buildEditState(account));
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
        idiomas: exists ? prev.idiomas.filter((l) => l !== lang) : [...prev.idiomas, lang],
      };
    });
  };

  const buildUpdatePayload = (): RemoteUpdateUserInput | null => {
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
      const isExternalEdit = editTarget.tipoAspirante === 'EXTERNO';
      const isGraduateEdit = !isExternalEdit && editForm.semestre === GRADUATE_SEMESTER_OPTION_VALUE;
      const parsedSem =
        !isExternalEdit && !isGraduateEdit && editForm.semestre !== ''
          ? Number.parseInt(editForm.semestre, 10)
          : null;
      return {
        nombre: editForm.nombre,
        correo: editForm.correo,
        telefono: editForm.telefono,
        rfc: editForm.rfc,
        carrera: editForm.carrera,
        semestre: isExternalEdit || isGraduateEdit ? null : Number.isInteger(parsedSem) ? parsedSem : null,
        turno: isExternalEdit || isGraduateEdit ? TURNO_NO_APLICA : editForm.turno,
        esEgresado: isExternalEdit ? false : isGraduateEdit,
        expectedUpdatedAt: editTarget.actualizadoEn,
      };
    }
    return {
      nombre: editForm.nombre,
      correo: editForm.correo,
      telefono: editForm.telefono,
      rfc: editForm.rfc,
      cargo: editForm.cargo,
      area: editForm.area,
      extension: editForm.extension,
      horarioAtencion: editForm.horarioAtencion,
      nextRole: editForm.nextRole !== editTarget.rol ? editForm.nextRole : undefined,
      confirmRoleChange: editForm.nextRole !== editTarget.rol ? editForm.confirmRoleChange : false,
      expectedUpdatedAt: editTarget.actualizadoEn,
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
    if (editTarget.rol === 'ALUMNO') {
      const isExternalEdit = editTarget.tipoAspirante === 'EXTERNO';
      const isGraduateEdit = !isExternalEdit && editForm.semestre === GRADUATE_SEMESTER_OPTION_VALUE;
      const parsedSem =
        !isExternalEdit && !isGraduateEdit && editForm.semestre !== ''
          ? Number.parseInt(editForm.semestre, 10)
          : null;
      const check = validateStudentAcademicRegistration({
        tipoAspirante: editTarget.tipoAspirante ?? 'INTERNO_IPN',
        semestre: isExternalEdit || isGraduateEdit ? null : parsedSem,
        esEgresado: isGraduateEdit,
        turno: isExternalEdit || isGraduateEdit ? TURNO_NO_APLICA : editForm.turno,
        allowLegacyEditTurnos: true,
      });
      if (!check.ok) {
        setEditLocalError(check.error);
        return;
      }
    }
    if (editForm.nextRole !== editTarget.rol) {
      if (!isStaffRoleTransitionAllowed(editTarget.rol, editForm.nextRole)) {
        setEditLocalError('Transición de rol bloqueada por seguridad de integridad académica.');
        return;
      }
      if (!editForm.confirmRoleChange) {
        setEditLocalError('Marca la casilla de confirmación para autorizar el cambio de rol.');
        return;
      }
    }

    setConfirmEditPending(true);
  };

  const handleConfirmEditSave = async () => {
    if (!editTarget || submitting) return;
    const payload = buildUpdatePayload();
    if (!payload) return;

    setConfirmEditPending(false);
    setSubmitting(true);
    const res = await service.updateUser(editTarget.authUserId, editTarget.rol, payload);
    setSubmitting(false);

    if (!res.ok) {
      setEditLocalError(res.error);
      onError(res.error);
      return;
    }

    handleCloseEditModal();
    onSuccess(res.message || 'Usuario actualizado correctamente en Supabase.');
    await loadDirectory();
  };

  const editableTeacherLanguages = editForm
    ? Array.from(
        new Set([...(activeLanguages.length > 0 ? activeLanguages : ['Inglés']), ...editForm.idiomas])
      )
    : activeLanguages;

  const isStaffEditTarget =
    editTarget !== null &&
    (editTarget.rol === 'ADMIN' ||
      editTarget.rol === 'COORDINADOR' ||
      editTarget.rol === 'ADMINISTRATIVO');

  return (
    <div
      data-testid="remote-user-management-view"
      style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}
    >
      <SectionHeader
        title="Gestión de usuarios y roles"
        subtitle="Administración centralizada sobre Supabase Auth, celex_user_roles, perfiles institucionales y auditoría verificada en servidor"
        action={
          <div style={{ display: 'inline-flex', gap: '0.45rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loading || submitting}
              onClick={() => void loadDirectory()}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <RefreshCw size={14} />
              Actualizar
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={submitting}
              onClick={() => {
                clearCreateForm();
                setShowCreateForm((prev) => !prev);
              }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            >
              {showCreateForm ? <X size={15} /> : <Plus size={15} />}
              {showCreateForm ? 'Cerrar formulario' : 'Nueva cuenta institucional'}
            </button>
          </div>
        }
      />

      {/* Aviso de seguridad de arquitectura remota */}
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
        <ShieldCheck
          size={17}
          color="#18794E"
          style={{ flexShrink: 0, marginTop: '2px' }}
        />
        <div>
          <strong>Gestión centralizada activa (SUPABASE_AUTH):</strong> las operaciones privilegiadas
          se ejecutan mediante la Edge Function verificada <code>admin-user-management</code> con
          autorización por servidor (<code>celex_user_roles</code> +{' '}
          <code>trg_guard_last_active_admin</code> + RLS). Nunca se almacenan contraseñas en tablas
          públicas ni se exponen llaves privilegiadas en el navegador.
        </div>
      </div>

      {/* KPIs */}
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
              {loading ? '—' : kpi.value}
            </div>
          </div>
        ))}
      </div>

      {/* Error de carga (sin simular datos locales ni operaciones exitosas) */}
      {loadError && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
          <InlineNotice type="error" text={loadError} />
        </div>
      )}

      {/* Formulario de alta controlada para los 5 roles */}
      {showCreateForm && (
        <form
          onSubmit={(e) => void handleCreateSubmit(e)}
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
              Alta centralizada de cuenta institucional en Supabase Auth
            </h4>
          </div>

          {createLocalError && <InlineNotice type="error" text={createLocalError} />}

          {pendingLinkCandidate && (
            <div
              role="alert"
              style={{
                padding: '0.8rem 0.95rem',
                borderRadius: '8px',
                border: '1px solid var(--ipn-oro)',
                backgroundColor: 'var(--bg-alt)',
                fontSize: '0.82rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
                <Link2 size={15} />
                <span>Vinculación explícita requerida (no se auto-vincula por correo)</span>
              </div>
              <div>
                Se detectó un perfil preexistente sin cuenta: <strong>{pendingLinkCandidate.nombreCompleto}</strong>{' '}
                ({pendingLinkCandidate.profileType} · ID <code>{pendingLinkCandidate.profileId}</code> ·{' '}
                {pendingLinkCandidate.identificador}).
              </div>
              <div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setCreateForm((prev) => ({
                      ...prev,
                      linkExistingProfileId: pendingLinkCandidate.profileId,
                      nombre: pendingLinkCandidate.nombreCompleto,
                    }));
                    setPendingLinkCandidate(null);
                    setCreateLocalError(null);
                  }}
                >
                  Autorizar vinculación con {pendingLinkCandidate.profileId}
                </button>
              </div>
            </div>
          )}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: '0.75rem',
            }}
          >
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="rum-role">
                Rol autorizado *
              </label>
              <select
                id="rum-role"
                className="form-control"
                value={createForm.rol}
                onChange={(e) =>
                  setCreateForm((prev) => ({
                    ...prev,
                    rol: e.target.value as UserRole,
                    linkExistingProfileId: '',
                  }))
                }
              >
                <option value="COORDINADOR">Coordinador CELEX</option>
                <option value="ADMINISTRATIVO">Personal Administrativo (Ventanilla)</option>
                <option value="ADMIN">Administrador del sistema (ADMIN)</option>
                <option value="DOCENTE">Docente de lenguas</option>
                <option value="ALUMNO">Alumno (IPN o Externo)</option>
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="rum-name">
                Nombre completo *
              </label>
              <input
                id="rum-name"
                type="text"
                className="form-control"
                required
                placeholder="Ej. Lic. Elena Ramírez Soto"
                value={createForm.nombre}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, nombre: e.target.value }))}
              />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="rum-email">
                Correo electrónico *
              </label>
              <input
                id="rum-email"
                type="email"
                className="form-control"
                required
                placeholder="nombre.apellido@ipn.mx"
                value={createForm.correo}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, correo: e.target.value }))}
              />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="rum-phone">
                Teléfono
              </label>
              <input
                id="rum-phone"
                type="tel"
                className="form-control"
                placeholder="5556242000"
                value={createForm.telefono}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, telefono: e.target.value }))}
              />
            </div>

            {(createForm.rol === 'ADMIN' ||
              createForm.rol === 'COORDINADOR' ||
              createForm.rol === 'ADMINISTRATIVO') && (
              <>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="rum-cargo">
                    Cargo institucional
                  </label>
                  <input
                    id="rum-cargo"
                    type="text"
                    className="form-control"
                    placeholder="Ej. Coordinador Académico CELEX"
                    value={createForm.cargo}
                    onChange={(e) => setCreateForm((prev) => ({ ...prev, cargo: e.target.value }))}
                  />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="rum-area">
                    Área / Adscripción
                  </label>
                  <input
                    id="rum-area"
                    type="text"
                    className="form-control"
                    placeholder="Ej. CELEX · UPIICSA IPN"
                    value={createForm.area}
                    onChange={(e) => setCreateForm((prev) => ({ ...prev, area: e.target.value }))}
                  />
                </div>
              </>
            )}

            {(createForm.rol === 'DOCENTE' || createForm.rol === 'ALUMNO') &&
              linkableProfilesForCreateRole.length > 0 && (
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="rum-link-profile">
                    Vinculación explícita a perfil previo (opcional)
                  </label>
                  <select
                    id="rum-link-profile"
                    className="form-control"
                    value={createForm.linkExistingProfileId}
                    onChange={(e) => {
                      const chosenId = e.target.value;
                      const match = linkableProfilesForCreateRole.find(
                        (p) => p.profileId === chosenId
                      );
                      setCreateForm((prev) => ({
                        ...prev,
                        linkExistingProfileId: chosenId,
                        nombre: match ? match.nombreCompleto : prev.nombre,
                      }));
                    }}
                  >
                    <option value="">Crear perfil nuevo (sin vincular previo)</option>
                    {linkableProfilesForCreateRole.map((cand) => (
                      <option key={cand.profileId} value={cand.profileId}>
                        {cand.nombreCompleto} ({cand.identificador})
                      </option>
                    ))}
                  </select>
                </div>
              )}

            {createForm.rol === 'DOCENTE' && !createForm.linkExistingProfileId && (
              <>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="rum-lang">
                    Idioma principal
                  </label>
                  <select
                    id="rum-lang"
                    className="form-control"
                    value={createForm.idiomaDocente}
                    onChange={(e) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        idiomaDocente: e.target.value as LanguageCategory,
                      }))
                    }
                    required
                    disabled={activeLanguages.length === 0}
                  >
                    {activeLanguages.length === 0 ? (
                      <option value="">Sin idiomas activos en catálogo remoto</option>
                    ) : (
                      activeLanguages.map((lang) => (
                        <option key={lang} value={lang}>
                          {lang}
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="rum-spec">
                    Especialidad docente
                  </label>
                  <input
                    id="rum-spec"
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

            {createForm.rol === 'ALUMNO' && !createForm.linkExistingProfileId && (
              <>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="rum-tipo-asp">
                    Tipo de aspirante *
                  </label>
                  <select
                    id="rum-tipo-asp"
                    className="form-control"
                    value={createForm.tipoAspirante}
                    onChange={(e) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        tipoAspirante: e.target.value as TipoAspirante,
                      }))
                    }
                  >
                    <option value="INTERNO_IPN">Interno IPN</option>
                    <option value="EXTERNO">Público Externo</option>
                  </select>
                </div>
                {createForm.tipoAspirante === 'INTERNO_IPN' && (
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" htmlFor="rum-boleta">
                      Boleta IPN (10 dígitos) *
                    </label>
                    <input
                      id="rum-boleta"
                      type="text"
                      className="form-control"
                      required
                      maxLength={10}
                      placeholder="2026600123"
                      value={createForm.boleta}
                      onChange={(e) =>
                        setCreateForm((prev) => ({ ...prev, boleta: e.target.value }))
                      }
                    />
                  </div>
                )}
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="rum-rfc">
                    RFC (12-13 caracteres) *
                  </label>
                  <input
                    id="rum-rfc"
                    type="text"
                    className="form-control"
                    required
                    maxLength={13}
                    placeholder="HERA030415XX8"
                    value={createForm.rfc}
                    onChange={(e) =>
                      setCreateForm((prev) => ({ ...prev, rfc: e.target.value.toUpperCase() }))
                    }
                  />
                </div>
                {createForm.tipoAspirante === 'INTERNO_IPN' && (
                  <>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="rum-career">
                        Carrera / Programa *
                      </label>
                      <select
                        id="rum-career"
                        className="form-control"
                        value={createForm.carrera}
                        onChange={(e) =>
                          setCreateForm((prev) => ({
                            ...prev,
                            carrera: e.target.value as CareerUPIICSA,
                          }))
                        }
                        required
                        disabled={activeCareers.length === 0}
                      >
                        {activeCareers.length === 0 ? (
                          <option value="">Sin carreras activas en catálogo remoto</option>
                        ) : (
                          activeCareers.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="rum-semestre">
                        Semestre / Situación *
                      </label>
                      <select
                        id="rum-semestre"
                        data-testid="rum-create-semestre"
                        className="form-control"
                        required
                        value={createForm.semestre}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setCreateForm((prev) => ({
                            ...prev,
                            semestre: nextVal,
                            turno:
                              nextVal === GRADUATE_SEMESTER_OPTION_VALUE
                                ? TURNO_NO_APLICA
                                : prev.turno === TURNO_NO_APLICA
                                ? ''
                                : prev.turno,
                          }));
                        }}
                      >
                        <option value="">Selecciona semestre…</option>
                        {AVAILABLE_SEMESTERS_FALLBACK.map((sem) => (
                          <option key={sem} value={String(sem)}>
                            {sem}° semestre
                          </option>
                        ))}
                        <option value={GRADUATE_SEMESTER_OPTION_VALUE}>Egresado</option>
                      </select>
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="rum-turno">
                        Turno escolar *
                      </label>
                      {createForm.semestre === GRADUATE_SEMESTER_OPTION_VALUE ? (
                        <input
                          id="rum-turno"
                          data-testid="rum-create-turno"
                          type="text"
                          className="form-control"
                          value={TURNO_NO_APLICA}
                          readOnly
                          disabled
                        />
                      ) : (
                        <select
                          id="rum-turno"
                          data-testid="rum-create-turno"
                          className="form-control"
                          required
                          value={createForm.turno}
                          onChange={(e) =>
                            setCreateForm((prev) => ({ ...prev, turno: e.target.value as TurnoType | '' }))
                          }
                        >
                          <option value="">Selecciona turno…</option>
                          {SCHOOL_TURNOS_IPN.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </>
                )}
              </>
            )}

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="rum-pass">
                Contraseña individual inicial (mín. 8 caracteres) *
              </label>
              <input
                id="rum-pass"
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
              <label className="form-label" htmlFor="rum-pass-confirm">
                Confirmar contraseña *
              </label>
              <input
                id="rum-pass-confirm"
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
              disabled={submitting}
              onClick={() => {
                clearCreateForm();
                setShowCreateForm(false);
              }}
            >
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              {submitting ? 'Procesando en Supabase…' : 'Crear cuenta centralizada'}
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
            placeholder="Buscar por nombre, correo, boleta o área..."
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

      {/* Estado de carga / vacío / tabla centralizada */}
      {loading ? (
        <div
          role="status"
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
          Cargando directorio centralizado de usuarios desde Supabase…
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          title="Sin cuentas coincidentes"
          description={
            loadError
              ? 'No fue posible recuperar el directorio remoto. Verifica el despliegue de la Edge Function admin-user-management y reintenta.'
              : 'Ajusta los filtros de búsqueda, rol o estado para consultar las cuentas registradas.'
          }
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
                <th>Nombre / Adscripción</th>
                <th>Identificador / Correo</th>
                <th>Rol</th>
                <th>Estado</th>
                <th>Vinculación y alta</th>
                <th style={{ textAlign: 'right' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((acc) => {
                const cannotInactivate = acc.activo && acc.isLastActiveAdmin;
                return (
                  <tr key={acc.authUserId}>
                    <td style={{ fontWeight: 600 }}>
                      <div>{acc.nombre}</div>
                      {(acc.cargo || acc.area || acc.especialidad || acc.carrera) && (
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', fontWeight: 400 }}>
                          {[acc.cargo, acc.area].filter(Boolean).join(' · ') ||
                            acc.especialidad ||
                            acc.carrera}
                          {acc.rol === 'ALUMNO' && (
                            <>
                              {' · '}
                              {formatStudentSemesterDisplay({
                                tipoAspirante: acc.tipoAspirante,
                                semestre: acc.semestre,
                                estadoAdministrativo: acc.estadoAdministrativo,
                              })}
                              {' · '}
                              {formatStudentTurnoDisplay({
                                tipoAspirante: acc.tipoAspirante,
                                turno: acc.turno,
                              })}
                            </>
                          )}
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
                      <StatusBadge label={ROLE_LABELS[acc.rol]} tone={ROLE_BADGE_TONE[acc.rol]} />
                    </td>
                    <td>
                      <StatusBadge
                        label={acc.activo ? 'ACTIVA' : 'INACTIVA'}
                        tone={acc.activo ? 'success' : 'danger'}
                      />
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <StatusBadge
                          label={acc.profileLinked ? `Vinculado (${acc.profileType})` : 'Sin perfil'}
                          tone={acc.profileLinked ? 'info' : 'warning'}
                        />
                        <span style={{ fontSize: '0.71rem', color: 'var(--text-muted)' }}>
                          {formatDateShort(acc.creadoEn)}
                        </span>
                      </div>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div
                        style={{
                          display: 'inline-flex',
                          gap: '0.4rem',
                          flexWrap: 'wrap',
                          justifyContent: 'flex-end',
                        }}
                      >
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={submitting}
                          onClick={() => openEditModal(acc)}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.76rem' }}
                        >
                          <Pencil size={13} />
                          Editar
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={submitting}
                          onClick={() => {
                            setResetTarget(acc);
                            setResetMode('ADMIN_SET_PASSWORD');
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
                          disabled={cannotInactivate || submitting}
                          title={
                            cannotInactivate
                              ? 'Protección activa: no es posible desactivar la última cuenta ADMIN activa.'
                              : acc.activo
                              ? 'Desactivar acceso y revocar sesiones'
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

      {/* Bitácora remota de auditoría verificada en servidor */}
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
          Bitácora verificada en servidor — Gestión de usuarios ({auditEvents.length})
        </h4>
        {auditEvents.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            No hay eventos de administración de usuarios registrados aún.
          </p>
        ) : (
          <div className="audit-log-scroll" data-testid="remote-users-audit-table">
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
                    <td className="audit-col-date">{formatDateShort(ev.timestamp)}</td>
                    <td className="audit-col-action">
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

      {/* Confirmación de activación / inactivación */}
      {toggleTarget && (
        <ConfirmModal
          isOpen={true}
          title={
            toggleTarget.nextActive
              ? `Reactivar cuenta (${toggleTarget.account.rol})`
              : `Desactivar cuenta (${toggleTarget.account.rol})`
          }
          message={
            toggleTarget.nextActive
              ? `¿Confirmas reactivar el acceso centralizado de ${toggleTarget.account.nombre} (${toggleTarget.account.correo})?`
              : `¿Confirmas desactivar a ${toggleTarget.account.nombre} (${toggleTarget.account.correo})? Se bloqueará inmediatamente su acceso en RLS/RPC, se revocarán sus sesiones activas en Supabase Auth y se conservará íntegro su historial.`
          }
          confirmLabel={toggleTarget.nextActive ? 'Reactivar cuenta' : 'Desactivar cuenta'}
          onCancel={() => setToggleTarget(null)}
          onConfirm={() => void handleConfirmToggle()}
        />
      )}

      {/* Modal de edición controlada */}
      {editTarget && editForm && (
        <div className="modal-overlay" onClick={handleCloseEditModal} style={{ zIndex: 1000 }}>
          <div
            className="modal-content"
            style={{ maxWidth: '640px', maxHeight: '90vh', overflowY: 'auto', padding: '1.25rem' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Pencil size={18} color="var(--portal-icon-color)" />
                <h4 style={{ margin: 0, color: 'var(--header-title-color)' }}>
                  Editar usuario en Supabase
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
                justifyContent: 'space-between',
              }}
            >
              <span>
                <strong>Rol actual:</strong> {ROLE_LABELS[editTarget.rol]}
                {editTarget.boleta ? ` · Boleta: ${editTarget.boleta}` : ''}
              </span>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                Se conservan UID Auth, historial académico, inscripciones y auditoría.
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
                  <label className="form-label" htmlFor="rum-edit-name">
                    Nombre completo *
                  </label>
                  <input
                    id="rum-edit-name"
                    type="text"
                    className="form-control"
                    required
                    value={editForm.nombre}
                    onChange={(e) => setEditForm({ ...editForm, nombre: e.target.value })}
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="rum-edit-email">
                    Correo electrónico *
                  </label>
                  <input
                    id="rum-edit-email"
                    type="email"
                    className="form-control"
                    required
                    value={editForm.correo}
                    onChange={(e) => setEditForm({ ...editForm, correo: e.target.value })}
                  />
                  {editForm.correo.trim().toLowerCase() !== editTarget.correo.toLowerCase() && (
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                      El correo se sincronizará atómicamente en Supabase Auth y en el perfil institucional.
                    </div>
                  )}
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="rum-edit-phone">
                    Teléfono
                  </label>
                  <input
                    id="rum-edit-phone"
                    type="tel"
                    className="form-control"
                    value={editForm.telefono}
                    onChange={(e) => setEditForm({ ...editForm, telefono: e.target.value })}
                  />
                </div>

                {isStaffEditTarget && (
                  <>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="rum-edit-cargo">
                        Cargo institucional
                      </label>
                      <input
                        id="rum-edit-cargo"
                        type="text"
                        className="form-control"
                        value={editForm.cargo}
                        onChange={(e) => setEditForm({ ...editForm, cargo: e.target.value })}
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="rum-edit-area">
                        Área / Adscripción
                      </label>
                      <input
                        id="rum-edit-area"
                        type="text"
                        className="form-control"
                        value={editForm.area}
                        onChange={(e) => setEditForm({ ...editForm, area: e.target.value })}
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="rum-edit-role">
                        Rol de personal (transición segura)
                      </label>
                      <select
                        id="rum-edit-role"
                        className="form-control"
                        disabled={editTarget.isLastActiveAdmin}
                        value={editForm.nextRole}
                        onChange={(e) =>
                          setEditForm({
                            ...editForm,
                            nextRole: e.target.value as UserRole,
                            confirmRoleChange: false,
                          })
                        }
                      >
                        <option value="ADMIN">Administrador (ADMIN)</option>
                        <option value="COORDINADOR">Coordinador</option>
                        <option value="ADMINISTRATIVO">Administrativo</option>
                      </select>
                    </div>
                  </>
                )}

                {editTarget.rol === 'DOCENTE' && (
                  <>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="rum-edit-spec">
                        Especialidad docente *
                      </label>
                      <input
                        id="rum-edit-spec"
                        type="text"
                        className="form-control"
                        required
                        value={editForm.especialidad}
                        onChange={(e) => setEditForm({ ...editForm, especialidad: e.target.value })}
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="rum-edit-cert">
                        Certificaciones
                      </label>
                      <input
                        id="rum-edit-cert"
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

                {editTarget.rol === 'ALUMNO' && (
                  <>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="rum-edit-rfc">
                        RFC *
                      </label>
                      <input
                        id="rum-edit-rfc"
                        type="text"
                        className="form-control"
                        maxLength={13}
                        required
                        value={editForm.rfc}
                        onChange={(e) =>
                          setEditForm({ ...editForm, rfc: e.target.value.toUpperCase() })
                        }
                      />
                    </div>
                    {editTarget.tipoAspirante !== 'EXTERNO' && (
                      <>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                          <label className="form-label" htmlFor="rum-edit-career">
                            Carrera / Programa
                          </label>
                          <select
                            id="rum-edit-career"
                            className="form-control"
                            value={editForm.carrera}
                            onChange={(e) =>
                              setEditForm({ ...editForm, carrera: e.target.value as CareerUPIICSA })
                            }
                          >
                            {Array.from(new Set([...activeCareers, editForm.carrera].filter(Boolean))).map((c) => {
                              const isHistoricalInactive =
                                activeCareers.length > 0 && !activeCareers.includes(c);
                              return (
                                <option key={c} value={c}>
                                  {isHistoricalInactive ? `${c} (inactiva — histórica conservada)` : c}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                          <label className="form-label" htmlFor="rum-edit-semestre">
                            Semestre / Situación *
                          </label>
                          <select
                            id="rum-edit-semestre"
                            data-testid="rum-edit-semestre"
                            className="form-control"
                            required
                            value={editForm.semestre}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setEditForm({
                                ...editForm,
                                semestre: nextVal,
                                turno:
                                  nextVal === GRADUATE_SEMESTER_OPTION_VALUE
                                    ? TURNO_NO_APLICA
                                    : editForm.turno === TURNO_NO_APLICA
                                    ? ''
                                    : editForm.turno,
                              });
                            }}
                          >
                            <option value="">Selecciona semestre…</option>
                            {AVAILABLE_SEMESTERS_FALLBACK.map((sem) => (
                              <option key={sem} value={String(sem)}>
                                {sem}° semestre
                              </option>
                            ))}
                            <option value={GRADUATE_SEMESTER_OPTION_VALUE}>Egresado</option>
                          </select>
                        </div>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                          <label className="form-label" htmlFor="rum-edit-turno">
                            Turno escolar *
                          </label>
                          {editForm.semestre === GRADUATE_SEMESTER_OPTION_VALUE ? (
                            <input
                              id="rum-edit-turno"
                              data-testid="rum-edit-turno"
                              type="text"
                              className="form-control"
                              value={TURNO_NO_APLICA}
                              readOnly
                              disabled
                            />
                          ) : (
                            <select
                              id="rum-edit-turno"
                              data-testid="rum-edit-turno"
                              className="form-control"
                              required
                              value={editForm.turno}
                              onChange={(e) =>
                                setEditForm({ ...editForm, turno: e.target.value as TurnoType | '' })
                              }
                            >
                              <option value="">Selecciona turno…</option>
                              {Array.from(
                                new Set([
                                  ...SCHOOL_TURNOS_IPN,
                                  ...(editTarget.turno && LEGACY_EDIT_TURNOS.includes(editTarget.turno)
                                    ? [editTarget.turno]
                                    : []),
                                ])
                              ).map((t) => (
                                <option key={t} value={t}>
                                  {t}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      </>
                    )}
                    {editTarget.tipoAspirante === 'EXTERNO' && (
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="form-label" htmlFor="rum-edit-ext-info">
                          Semestre y turno (Aspirante Externo)
                        </label>
                        <input
                          id="rum-edit-ext-info"
                          type="text"
                          className="form-control"
                          value="No aplica (Aspirante Externo)"
                          readOnly
                          disabled
                        />
                      </div>
                    )}
                  </>
                )}
              </div>

              {isStaffEditTarget && editForm.nextRole !== editTarget.rol && (
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    fontSize: '0.82rem',
                    padding: '0.6rem 0.75rem',
                    borderRadius: '6px',
                    border: '1px solid var(--ipn-oro)',
                    backgroundColor: 'var(--bg-alt)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={editForm.confirmRoleChange}
                    onChange={(e) =>
                      setEditForm({ ...editForm, confirmRoleChange: e.target.checked })
                    }
                  />
                  <span>
                    Confirmo reasignar el rol de <strong>{editTarget.rol}</strong> a{' '}
                    <strong>{editForm.nextRole}</strong> (quedará registrado en auditoría).
                  </span>
                </label>
              )}

              {editTarget.rol === 'DOCENTE' && (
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
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.25rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={submitting}
                  onClick={handleCloseEditModal}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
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
          message={`¿Confirmas actualizar la cuenta ${editForm.nombre.trim()} (${editForm.correo.trim().toLowerCase()}) en Supabase preservando identidad Auth e historial?`}
          confirmLabel="Confirmar y guardar"
          onCancel={() => setConfirmEditPending(false)}
          onConfirm={() => void handleConfirmEditSave()}
        />
      )}

      {/* Modal de restablecimiento de contraseña (administrativo vs recuperación autónoma) */}
      {resetTarget && (
        <div className="modal-overlay" onClick={handleCloseResetModal} style={{ zIndex: 1000 }}>
          <div
            className="modal-content"
            style={{ maxWidth: '490px', padding: '1.25rem' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <h4 style={{ margin: 0, color: 'var(--header-title-color)' }}>
                Restablecimiento seguro de contraseña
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

            <p style={{ margin: '0 0 0.75rem', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              Cuenta: <strong>{resetTarget.nombre}</strong> ({resetTarget.correo} ·{' '}
              {ROLE_LABELS[resetTarget.rol]}).
            </p>

            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.85rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`btn btn-sm ${resetMode === 'ADMIN_SET_PASSWORD' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setResetMode('ADMIN_SET_PASSWORD');
                  setResetLocalError(null);
                }}
              >
                Restablecimiento administrativo
              </button>
              <button
                type="button"
                className={`btn btn-sm ${resetMode === 'USER_RECOVERY_LINK' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setResetMode('USER_RECOVERY_LINK');
                  setResetPassword('');
                  setResetConfirmPassword('');
                  setResetLocalError(null);
                }}
              >
                Recuperación autónoma por correo
              </button>
            </div>

            {resetLocalError && (
              <div style={{ marginBottom: '0.75rem' }}>
                <InlineNotice type="error" text={resetLocalError} />
              </div>
            )}

            <form
              onSubmit={(e) => void handleResetSubmit(e)}
              style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}
            >
              {resetMode === 'ADMIN_SET_PASSWORD' ? (
                <>
                  <p style={{ margin: 0, fontSize: '0.79rem', color: 'var(--text-muted)' }}>
                    La nueva contraseña se transmite cifrada por HTTPS al endpoint seguro, actualiza
                    Supabase Auth, invalida de inmediato los access tokens previos en RLS/RPC y
                    revoca los refresh tokens. Nunca se guarda en logs, respuestas ni bitácoras.
                  </p>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" htmlFor="rum-reset-pw">
                      Nueva contraseña individual (mín. 8 caracteres) *
                    </label>
                    <input
                      id="rum-reset-pw"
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
                    <label className="form-label" htmlFor="rum-reset-confirm">
                      Confirmar nueva contraseña *
                    </label>
                    <input
                      id="rum-reset-confirm"
                      type="password"
                      className="form-control"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={resetConfirmPassword}
                      onChange={(e) => setResetConfirmPassword(e.target.value)}
                    />
                  </div>
                </>
              ) : (
                <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  Enviará un correo oficial de recuperación de Supabase Auth a{' '}
                  <strong>{resetTarget.correo}</strong> para que el usuario defina su propia
                  contraseña de forma autónoma (requiere buzón real activo).
                </p>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.25rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={submitting}
                  onClick={handleCloseResetModal}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
                  {submitting
                    ? 'Aplicando…'
                    : resetMode === 'ADMIN_SET_PASSWORD'
                    ? 'Actualizar contraseña e invalidar sesiones'
                    : 'Enviar recuperación autónoma'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
