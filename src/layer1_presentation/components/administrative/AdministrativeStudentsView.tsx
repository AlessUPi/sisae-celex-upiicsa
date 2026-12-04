// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: MÓDULO ADMINISTRATIVO DE GESTIÓN DE ALUMNOS Y EXPEDIENTE (FASE F.4)
// ============================================================================
// Implementa F.4.1–F.4.9 y F.4.14:
// - Directorio administrativo con indicadores dinámicos, búsqueda normalizada
//   (nombre, boleta, identificador externo, correo, folio) y filtros.
// - Alta administrativa (IPN / Externo) sin crear cuentas reales Supabase Auth.
// - Consulta detallada + Expediente administrativo consolidado (9 secciones).
// - Edición controlada de campos autorizados con protección de identificadores.
// - Baja temporal, Baja definitiva lógica (nunca física) y Reactivación.
// - Baja académica individual de inscripción con liberación única de cupo.
// ============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Edit3,
  Eye,
  FileText,
  Info,
  Lock,
  RotateCcw,
  Search,
  ShieldAlert,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  CareerUPIICSA,
  EnrollmentStatus,
  StudentAdministrativeStatus,
  TipoAspirante,
  TurnoType,
} from '../../../types';
import {
  adminStudentLifecycleService,
  type AdminStudentDetailData,
  type AdminStudentDirectoryRow,
  type StudentDossierEnrollmentRow,
} from '../../../layer2_business/adminStudentLifecycleService';
import {
  VALID_CAREERS_UPIICSA,
  VALID_TURNOS,
} from '../../../layer2_business/studentLifecycleRules';
import { formatDateOnlyMexicoCity, formatDateTimeMexicoCity } from '../../../utils/dateFormatter';
import { EmptyState, StatCard, StatusBadge, type BadgeTone } from '../teacher/teacherUi';
import {
  DocumentAvailabilityBadge,
  PaymentValidationBadge,
  RequestStatusBadge,
  ResponsiveTableWrapper,
  StudentAdminStatusBadge,
} from './administrativeUi';

interface AdministrativeStudentsViewProps {
  version: number;
  onInspectRequest?: (requestId: string) => void;
  onSuccess: (text: string) => void;
  onError: (text: string) => void;
}

const ENROLLMENT_STATUS_BADGE: Record<EnrollmentStatus, { label: string; tone: BadgeTone }> = {
  INSCRITO: { label: 'Inscrito', tone: 'info' },
  EN_CURSO: { label: 'En curso', tone: 'success' },
  ACREDITADO: { label: 'Acreditado (Histórico)', tone: 'neutral' },
  CANCELADO: { label: 'Dado de baja', tone: 'danger' },
};

const IPN_CAREERS = VALID_CAREERS_UPIICSA.filter(
  (c) => c !== 'Público Externo / Otra Institución'
);

type LifecycleModalMode = 'TEMP_WITHDRAW' | 'PERM_WITHDRAW' | 'REACTIVATE';

export const AdministrativeStudentsView: React.FC<AdministrativeStudentsViewProps> = ({
  version,
  onInspectRequest,
  onSuccess,
  onError,
}) => {
  const [localVersion, setLocalVersion] = useState(0);
  const [search, setSearch] = useState('');
  const [estadoFilter, setEstadoFilter] = useState<StudentAdministrativeStatus | 'TODOS'>('TODOS');
  const [tipoFilter, setTipoFilter] = useState<TipoAspirante | 'TODOS'>('TODOS');
  const [carreraFilter, setCarreraFilter] = useState<string>('TODOS');

  // Modales
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [detailStudentId, setDetailStudentId] = useState<string | null>(null);
  const [editStudentId, setEditStudentId] = useState<string | null>(null);
  const [lifecycleModal, setLifecycleModal] = useState<{
    studentId: string;
    mode: LifecycleModalMode;
  } | null>(null);
  const [withdrawEnrollmentTarget, setWithdrawEnrollmentTarget] =
    useState<StudentDossierEnrollmentRow | null>(null);

  // Estado formulario Alta
  const [createTipo, setCreateTipo] = useState<TipoAspirante>('INTERNO_IPN');
  const [createNombre, setCreateNombre] = useState('');
  const [createBoleta, setCreateBoleta] = useState('');
  const [createExtId, setCreateExtId] = useState('');
  const [createRfc, setCreateRfc] = useState('');
  const [createCorreo, setCreateCorreo] = useState('');
  const [createTelefono, setCreateTelefono] = useState('');
  const [createCarrera, setCreateCarrera] = useState<CareerUPIICSA>(IPN_CAREERS[0]);
  const [createUnidad, setCreateUnidad] = useState('UPIICSA');
  const [createInstitucion, setCreateInstitucion] = useState('');
  const [createSemestre, setCreateSemestre] = useState('5');
  const [createTurno, setCreateTurno] = useState<TurnoType>('Matutino');
  const [createError, setCreateError] = useState<string | null>(null);

  // Estado formulario Edición
  const [editNombre, setEditNombre] = useState('');
  const [editTelefono, setEditTelefono] = useState('');
  const [editCarrera, setEditCarrera] = useState<CareerUPIICSA>(IPN_CAREERS[0]);
  const [editUnidad, setEditUnidad] = useState('');
  const [editInstitucion, setEditInstitucion] = useState('');
  const [editSemestre, setEditSemestre] = useState('');
  const [editTurno, setEditTurno] = useState<TurnoType>('Matutino');
  const [editError, setEditError] = useState<string | null>(null);

  // Estado modal Baja / Reactivación
  const [lifecycleMotivo, setLifecycleMotivo] = useState('');
  const [lifecycleObs, setLifecycleObs] = useState('');
  const [lifecycleConfirmed, setLifecycleConfirmed] = useState(false);
  const [lifecycleConfirmedIrreversible, setLifecycleConfirmedIrreversible] = useState(false);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);

  // Estado modal Baja de inscripción
  const [enrWithdrawMotivo, setEnrWithdrawMotivo] = useState('');
  const [enrWithdrawConfirmed, setEnrWithdrawConfirmed] = useState(false);
  const [enrWithdrawError, setEnrWithdrawError] = useState<string | null>(null);

  // Cierre de modales con tecla Esc (F.4.14)
  useEffect(() => {
    const anyOpen =
      showCreateModal ||
      Boolean(detailStudentId) ||
      Boolean(editStudentId) ||
      Boolean(lifecycleModal) ||
      Boolean(withdrawEnrollmentTarget);
    if (!anyOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (withdrawEnrollmentTarget) {
        setWithdrawEnrollmentTarget(null);
      } else if (lifecycleModal) {
        setLifecycleModal(null);
      } else if (editStudentId) {
        setEditStudentId(null);
      } else if (showCreateModal) {
        setShowCreateModal(false);
      } else if (detailStudentId) {
        setDetailStudentId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    showCreateModal,
    detailStudentId,
    editStudentId,
    lifecycleModal,
    withdrawEnrollmentTarget,
  ]);

  const workspaceRes = useMemo(() => {
    void version;
    void localVersion;
    return adminStudentLifecycleService.getStudentsWorkspace({
      search,
      estadoAdministrativo: estadoFilter,
      tipoAspirante: tipoFilter,
      carrera: carreraFilter,
    });
  }, [version, localVersion, search, estadoFilter, tipoFilter, carreraFilter]);

  const detailRes = useMemo(() => {
    void version;
    void localVersion;
    if (!detailStudentId) return null;
    return adminStudentLifecycleService.getStudentDetail(detailStudentId);
  }, [detailStudentId, version, localVersion]);

  const lifecycleDetailRes = useMemo(() => {
    void version;
    void localVersion;
    if (!lifecycleModal) return null;
    return adminStudentLifecycleService.getStudentDetail(lifecycleModal.studentId);
  }, [lifecycleModal, version, localVersion]);

  const editDetailRes = useMemo(() => {
    void version;
    void localVersion;
    if (!editStudentId) return null;
    return adminStudentLifecycleService.getStudentDetail(editStudentId);
  }, [editStudentId, version, localVersion]);

  const refreshAll = () => setLocalVersion((v) => v + 1);

  if (!workspaceRes.success || !workspaceRes.data) {
    return (
      <EmptyState
        title="No fue posible cargar el directorio de alumnos"
        description={workspaceRes.message}
      />
    );
  }

  const { indicators, students, availableCareers } = workspaceRes.data;
  const hasFilters =
    Boolean(search.trim()) ||
    estadoFilter !== 'TODOS' ||
    tipoFilter !== 'TODOS' ||
    carreraFilter !== 'TODOS';

  const resetFilters = () => {
    setSearch('');
    setEstadoFilter('TODOS');
    setTipoFilter('TODOS');
    setCarreraFilter('TODOS');
  };

  const openCreateModal = () => {
    setCreateTipo('INTERNO_IPN');
    setCreateNombre('');
    setCreateBoleta('');
    setCreateExtId('');
    setCreateRfc('');
    setCreateCorreo('');
    setCreateTelefono('');
    setCreateCarrera(IPN_CAREERS[0]);
    setCreateUnidad('UPIICSA');
    setCreateInstitucion('');
    setCreateSemestre('5');
    setCreateTurno('Matutino');
    setCreateError(null);
    setShowCreateModal(true);
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);

    const res = adminStudentLifecycleService.createStudent({
      nombreCompleto: createNombre,
      tipoAspirante: createTipo,
      boleta: createTipo === 'INTERNO_IPN' ? createBoleta : undefined,
      identificadorExterno: createTipo === 'EXTERNO' ? createExtId : undefined,
      rfc: createRfc || undefined,
      correo: createCorreo,
      telefono: createTelefono,
      carrera: createTipo === 'INTERNO_IPN' ? createCarrera : 'Público Externo / Otra Institución',
      unidadAcademica: createTipo === 'INTERNO_IPN' ? createUnidad : createInstitucion,
      institucionProcedencia: createTipo === 'EXTERNO' ? createInstitucion : createUnidad,
      semestre: createTipo === 'INTERNO_IPN' && createSemestre ? Number(createSemestre) : undefined,
      turno: createTurno,
    });

    if (!res.success) {
      setCreateError(res.message);
      onError(res.message);
      return;
    }

    setShowCreateModal(false);
    refreshAll();
    onSuccess(res.message);
  };

  const openEditModal = (row: AdminStudentDirectoryRow) => {
    const st = row.student;
    setEditNombre(st.nombreCompleto);
    setEditTelefono(st.telefono || '');
    setEditCarrera(st.carrera);
    setEditUnidad(st.unidadAcademica || '');
    setEditInstitucion(st.institucionProcedencia || st.unidadAcademica || '');
    setEditSemestre(st.semestre ? String(st.semestre) : '');
    setEditTurno(st.turno || 'Matutino');
    setEditError(null);
    setEditStudentId(st.id);
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editStudentId || !editDetailRes?.data) return;
    setEditError(null);
    const st = editDetailRes.data.student;

    const res = adminStudentLifecycleService.updateStudent(editStudentId, {
      nombreCompleto: editNombre,
      telefono: editTelefono,
      carrera: st.tipoAspirante === 'INTERNO_IPN' ? editCarrera : undefined,
      unidadAcademica: st.tipoAspirante === 'INTERNO_IPN' ? editUnidad : undefined,
      institucionProcedencia: st.tipoAspirante === 'EXTERNO' ? editInstitucion : undefined,
      semestre:
        st.tipoAspirante === 'INTERNO_IPN' && editSemestre ? Number(editSemestre) : undefined,
      turno: editTurno,
    });

    if (!res.success) {
      setEditError(res.message);
      onError(res.message);
      return;
    }

    setEditStudentId(null);
    refreshAll();
    onSuccess(res.message);
  };

  const openLifecycleModal = (studentId: string, mode: LifecycleModalMode) => {
    setLifecycleMotivo('');
    setLifecycleObs('');
    setLifecycleConfirmed(false);
    setLifecycleConfirmedIrreversible(false);
    setLifecycleError(null);
    setLifecycleModal({ studentId, mode });
  };

  const handleLifecycleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!lifecycleModal) return;
    setLifecycleError(null);

    let res;
    if (lifecycleModal.mode === 'TEMP_WITHDRAW') {
      res = adminStudentLifecycleService.withdrawStudentTemporarily(lifecycleModal.studentId, {
        motivo: lifecycleMotivo,
        observaciones: lifecycleObs,
        confirmed: lifecycleConfirmed,
      });
    } else if (lifecycleModal.mode === 'PERM_WITHDRAW') {
      res = adminStudentLifecycleService.withdrawStudentPermanently(lifecycleModal.studentId, {
        motivo: lifecycleMotivo,
        observaciones: lifecycleObs,
        confirmed: lifecycleConfirmed,
        confirmedIrreversible: lifecycleConfirmedIrreversible,
      });
    } else {
      res = adminStudentLifecycleService.reactivateStudent(lifecycleModal.studentId, {
        motivo: lifecycleMotivo,
        observaciones: lifecycleObs,
        confirmed: lifecycleConfirmed,
      });
    }

    if (!res.success) {
      setLifecycleError(res.message);
      onError(res.message);
      return;
    }

    setLifecycleModal(null);
    refreshAll();
    onSuccess(res.message);
  };

  const openWithdrawEnrollmentModal = (row: StudentDossierEnrollmentRow) => {
    setEnrWithdrawMotivo('');
    setEnrWithdrawConfirmed(false);
    setEnrWithdrawError(null);
    setWithdrawEnrollmentTarget(row);
  };

  const handleWithdrawEnrollmentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!withdrawEnrollmentTarget) return;
    setEnrWithdrawError(null);

    const res = adminStudentLifecycleService.withdrawEnrollment(
      withdrawEnrollmentTarget.enrollment.id,
      {
        motivo: enrWithdrawMotivo,
        confirmed: enrWithdrawConfirmed,
      }
    );

    if (!res.success) {
      setEnrWithdrawError(res.message);
      onError(res.message);
      return;
    }

    setWithdrawEnrollmentTarget(null);
    refreshAll();
    onSuccess(res.message);
  };

  const detailData: AdminStudentDetailData | null =
    detailRes && detailRes.success && detailRes.data ? detailRes.data : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0, width: '100%' }}>
      {/* Encabezado y acción principal */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
        }}
      >
        <div style={{ minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: '1.3rem', color: 'var(--header-title-color)' }}>
            Gestión de alumnos y ciclo de vida académico
          </h2>
          <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            Directorio administrativo, altas, edición controlada, bajas, reactivaciones, bajas de
            inscripciones y expediente consolidado (DEMO_ISOLATED).
          </p>
        </div>

        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={openCreateModal}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
        >
          <UserPlus size={15} aria-hidden="true" />
          <span>Registrar alumno</span>
        </button>
      </div>

      {/* Indicadores dinámicos (F.4.1) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(165px, 100%), 1fr))',
          gap: '0.75rem',
        }}
      >
        <StatCard
          label="Total registrados"
          value={indicators.totalAlumnos}
          hint="Expedientes en repositorio"
          tone="guinda"
        />
        <StatCard
          label="Alumnos activos"
          value={indicators.activos}
          hint="Elegibles para trámites"
          tone="success"
        />
        <StatCard
          label="Baja temporal"
          value={indicators.bajaTemporal}
          hint="Reactivables por ventanilla"
          tone="oro"
        />
        <StatCard
          label="Baja definitiva"
          value={indicators.bajaDefinitiva}
          hint="Baja lógica preservada"
          tone="guinda"
        />
        <StatCard
          label="Con inscripción activa"
          value={indicators.conInscripcionesActivas}
          hint="Estado INSCRITO o EN_CURSO"
          tone="info"
        />
      </div>

      {/* Búsqueda normalizada y filtros (F.4.1) */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '0.9rem 1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.75rem',
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(190px, 100%), 1fr))',
            gap: '0.65rem',
            alignItems: 'end',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <label
              htmlFor="admin-students-search"
              style={{
                display: 'block',
                fontSize: '0.76rem',
                fontWeight: 700,
                color: 'var(--text-secondary)',
                marginBottom: '0.3rem',
              }}
            >
              Buscar alumno
            </label>
            <div style={{ position: 'relative' }}>
              <Search
                size={15}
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
                id="admin-students-search"
                type="text"
                className="input-field"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Nombre, boleta, EXT/RFC, correo o folio..."
                style={{ paddingLeft: '2.1rem', width: '100%' }}
              />
            </div>
          </div>

          <div style={{ minWidth: 0 }}>
            <label
              htmlFor="admin-students-status-filter"
              style={{
                display: 'block',
                fontSize: '0.76rem',
                fontWeight: 700,
                color: 'var(--text-secondary)',
                marginBottom: '0.3rem',
              }}
            >
              Estado administrativo
            </label>
            <select
              id="admin-students-status-filter"
              className="input-field"
              value={estadoFilter}
              onChange={(e) =>
                setEstadoFilter(e.target.value as StudentAdministrativeStatus | 'TODOS')
              }
              style={{ width: '100%' }}
            >
              <option value="TODOS">Todos los estados</option>
              <option value="ACTIVO">Activo</option>
              <option value="BAJA_TEMPORAL">Baja temporal</option>
              <option value="BAJA_DEFINITIVA">Baja definitiva</option>
            </select>
          </div>

          <div style={{ minWidth: 0 }}>
            <label
              htmlFor="admin-students-type-filter"
              style={{
                display: 'block',
                fontSize: '0.76rem',
                fontWeight: 700,
                color: 'var(--text-secondary)',
                marginBottom: '0.3rem',
              }}
            >
              Tipo de alumno
            </label>
            <select
              id="admin-students-type-filter"
              className="input-field"
              value={tipoFilter}
              onChange={(e) => setTipoFilter(e.target.value as TipoAspirante | 'TODOS')}
              style={{ width: '100%' }}
            >
              <option value="TODOS">Todos</option>
              <option value="INTERNO_IPN">Comunidad IPN</option>
              <option value="EXTERNO">Público externo</option>
            </select>
          </div>

          <div style={{ minWidth: 0 }}>
            <label
              htmlFor="admin-students-career-filter"
              style={{
                display: 'block',
                fontSize: '0.76rem',
                fontWeight: 700,
                color: 'var(--text-secondary)',
                marginBottom: '0.3rem',
              }}
            >
              Programa académico
            </label>
            <select
              id="admin-students-career-filter"
              className="input-field"
              value={carreraFilter}
              onChange={(e) => setCarreraFilter(e.target.value)}
              style={{ width: '100%' }}
            >
              <option value="TODOS">Todos los programas</option>
              {availableCareers.map((career) => (
                <option key={career} value={career}>
                  {career}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.5rem',
            fontSize: '0.8rem',
            color: 'var(--text-secondary)',
          }}
        >
          <span>
            Mostrando <strong>{students.length}</strong> de{' '}
            <strong>{indicators.totalAlumnos}</strong> expediente(s)
          </span>
          {hasFilters && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={resetFilters}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>Restablecer filtros</span>
            </button>
          )}
        </div>
      </div>

      {/* Tabla del directorio (F.4.1) */}
      {students.length === 0 ? (
        <EmptyState
          title="No se encontraron alumnos con los criterios actuales"
          description={
            hasFilters
              ? 'Ajusta la búsqueda o restablece los filtros para ver todos los expedientes registrados.'
              : 'Aún no existen alumnos registrados en el repositorio.'
          }
        />
      ) : (
        <ResponsiveTableWrapper>
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              minWidth: '820px',
              fontSize: '0.83rem',
            }}
          >
            <thead>
              <tr
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  borderBottom: '1px solid var(--border-color)',
                  textAlign: 'left',
                }}
              >
                <th style={{ padding: '0.7rem 0.75rem', fontWeight: 700 }}>Alumno</th>
                <th style={{ padding: '0.7rem 0.75rem', fontWeight: 700 }}>Identificador</th>
                <th style={{ padding: '0.7rem 0.75rem', fontWeight: 700 }}>Tipo</th>
                <th style={{ padding: '0.7rem 0.75rem', fontWeight: 700 }}>Contacto</th>
                <th style={{ padding: '0.7rem 0.75rem', fontWeight: 700 }}>Programa / Institución</th>
                <th style={{ padding: '0.7rem 0.75rem', fontWeight: 700 }}>Estado</th>
                <th style={{ padding: '0.7rem 0.75rem', fontWeight: 700 }}>Inscripciones activas</th>
                <th style={{ padding: '0.7rem 0.75rem', fontWeight: 700 }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {students.map((row) => (
                <tr
                  key={row.student.id}
                  style={{ borderBottom: '1px solid var(--border-color)' }}
                >
                  <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                    <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>
                      {row.student.nombreCompleto}
                    </div>
                    <div
                      style={{
                        fontSize: '0.73rem',
                        fontFamily: 'monospace',
                        color: 'var(--text-muted)',
                      }}
                    >
                      {row.student.id}
                    </div>
                  </td>
                  <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                    <div style={{ fontFamily: 'monospace', fontWeight: 600 }}>
                      {row.student.boleta}
                    </div>
                    {row.student.rfc && (
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                        RFC: {row.student.rfc}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                    <StatusBadge
                      label={row.student.tipoAspirante === 'INTERNO_IPN' ? 'Comunidad IPN' : 'Externo'}
                      tone={row.student.tipoAspirante === 'INTERNO_IPN' ? 'info' : 'neutral'}
                    />
                  </td>
                  <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                    <div style={{ overflowWrap: 'anywhere' }}>{row.student.correo}</div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      {row.student.telefono || 'Sin teléfono'}
                    </div>
                  </td>
                  <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                    <div>{row.student.carrera}</div>
                    {(row.student.institucionProcedencia || row.student.unidadAcademica) && (
                      <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                        {row.student.institucionProcedencia || row.student.unidadAcademica}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                    <StudentAdminStatusBadge estado={row.estadoAdministrativo} />
                  </td>
                  <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                    <span style={{ fontWeight: 700 }}>{row.activeEnrollmentsCount}</span>
                    {row.historicalEnrollmentsCount > 0 && (
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                        {row.historicalEnrollmentsCount} histórica(s)
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setDetailStudentId(row.student.id)}
                        title="Ver detalle y expediente consolidado"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                      >
                        <Eye size={13} aria-hidden="true" />
                        <span>Expediente</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openEditModal(row)}
                        title="Editar campos autorizados"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                      >
                        <Edit3 size={13} aria-hidden="true" />
                        <span>Editar</span>
                      </button>
                      {row.canWithdrawTemporarily && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openLifecycleModal(row.student.id, 'TEMP_WITHDRAW')}
                          style={{ color: 'var(--color-warning)' }}
                        >
                          Baja temporal
                        </button>
                      )}
                      {row.canReactivate && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openLifecycleModal(row.student.id, 'REACTIVATE')}
                          style={{ color: 'var(--color-success)' }}
                        >
                          Reactivar
                        </button>
                      )}
                      {row.canWithdrawPermanently && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openLifecycleModal(row.student.id, 'PERM_WITHDRAW')}
                          style={{ color: 'var(--color-danger)' }}
                        >
                          Baja definitiva
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ResponsiveTableWrapper>
      )}

      {/* =================================================================== */}
      {/* MODAL 1: REGISTRAR ALUMNO (F.4.2)                                   */}
      {/* =================================================================== */}
      {showCreateModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-student-title"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            zIndex: 1200,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '0.75rem',
          }}
        >
          <div
            className="admin-modal-card"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              width: '100%',
              maxWidth: '640px',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '1.15rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.9rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
              <h3 id="create-student-title" style={{ margin: 0, fontSize: '1.08rem', color: 'var(--header-title-color)' }}>
                Registrar expediente administrativo de alumno
              </h3>
              <button
                type="button"
                aria-label="Cerrar modal"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowCreateModal(false)}
              >
                <X size={15} />
              </button>
            </div>

            <div
              style={{
                padding: '0.7rem 0.85rem',
                borderRadius: '6px',
                backgroundColor: 'var(--color-info-bg)',
                border: '1px solid var(--border-color)',
                fontSize: '0.8rem',
                color: 'var(--text-main)',
                display: 'flex',
                gap: '0.5rem',
                alignItems: 'flex-start',
              }}
            >
              <Info size={16} color="var(--color-info)" style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>
                Esta acción registra exclusivamente el <strong>expediente administrativo</strong>{' '}
                (sin consumir cupo, sin crear solicitudes/inscripciones ni habilitar una cuenta real
                en Supabase Auth ni generar contraseñas).
              </span>
            </div>

            {createError && (
              <div
                role="alert"
                style={{
                  padding: '0.65rem 0.8rem',
                  borderRadius: '6px',
                  backgroundColor: 'var(--color-danger-bg)',
                  color: 'var(--color-danger)',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                }}
              >
                {createError}
              </div>
            )}

            <form onSubmit={handleCreateSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
                  gap: '0.7rem',
                }}
              >
                <div>
                  <label htmlFor="create-stu-tipo" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                    Tipo de alumno *
                  </label>
                  <select
                    id="create-stu-tipo"
                    className="input-field"
                    value={createTipo}
                    onChange={(e) => setCreateTipo(e.target.value as TipoAspirante)}
                  >
                    <option value="INTERNO_IPN">Comunidad IPN</option>
                    <option value="EXTERNO">Público externo</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="create-stu-nombre" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                    Nombre completo *
                  </label>
                  <input
                    id="create-stu-nombre"
                    className="input-field"
                    value={createNombre}
                    onChange={(e) => setCreateNombre(e.target.value)}
                    placeholder="Nombre(s) y apellidos"
                    required
                  />
                </div>

                {createTipo === 'INTERNO_IPN' ? (
                  <div>
                    <label htmlFor="create-stu-boleta" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                      Boleta IPN (10 dígitos) *
                    </label>
                    <input
                      id="create-stu-boleta"
                      className="input-field"
                      value={createBoleta}
                      onChange={(e) => setCreateBoleta(e.target.value)}
                      placeholder="Ej. 2026601234"
                      required
                    />
                  </div>
                ) : (
                  <div>
                    <label htmlFor="create-stu-ext" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                      Identificador externo o RFC *
                    </label>
                    <input
                      id="create-stu-ext"
                      className="input-field"
                      value={createExtId}
                      onChange={(e) => setCreateExtId(e.target.value)}
                      placeholder="RFC o EXT-..."
                      required
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="create-stu-rfc" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                    RFC (opcional)
                  </label>
                  <input
                    id="create-stu-rfc"
                    className="input-field"
                    value={createRfc}
                    onChange={(e) => setCreateRfc(e.target.value)}
                    placeholder="12 o 13 caracteres"
                  />
                </div>

                <div>
                  <label htmlFor="create-stu-correo" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                    Correo electrónico *
                  </label>
                  <input
                    id="create-stu-correo"
                    type="email"
                    className="input-field"
                    value={createCorreo}
                    onChange={(e) => setCreateCorreo(e.target.value)}
                    placeholder="correo@ejemplo.mx"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="create-stu-tel" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                    Teléfono (10 dígitos) *
                  </label>
                  <input
                    id="create-stu-tel"
                    className="input-field"
                    value={createTelefono}
                    onChange={(e) => setCreateTelefono(e.target.value)}
                    placeholder="5512345678"
                    required
                  />
                </div>

                {createTipo === 'INTERNO_IPN' ? (
                  <>
                    <div>
                      <label htmlFor="create-stu-carrera" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                        Programa académico IPN *
                      </label>
                      <select
                        id="create-stu-carrera"
                        className="input-field"
                        value={createCarrera}
                        onChange={(e) => setCreateCarrera(e.target.value as CareerUPIICSA)}
                      >
                        {IPN_CAREERS.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="create-stu-unidad" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                        Unidad académica
                      </label>
                      <input
                        id="create-stu-unidad"
                        className="input-field"
                        value={createUnidad}
                        onChange={(e) => setCreateUnidad(e.target.value)}
                      />
                    </div>
                    <div>
                      <label htmlFor="create-stu-sem" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                        Semestre (1–12)
                      </label>
                      <input
                        id="create-stu-sem"
                        type="number"
                        min={1}
                        max={12}
                        className="input-field"
                        value={createSemestre}
                        onChange={(e) => setCreateSemestre(e.target.value)}
                      />
                    </div>
                  </>
                ) : (
                  <div>
                    <label htmlFor="create-stu-inst" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                      Institución de procedencia *
                    </label>
                    <input
                      id="create-stu-inst"
                      className="input-field"
                      value={createInstitucion}
                      onChange={(e) => setCreateInstitucion(e.target.value)}
                      placeholder="Ej. UNAM / Empresa / Particular"
                      required
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="create-stu-turno" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                    Turno preferente
                  </label>
                  <select
                    id="create-stu-turno"
                    className="input-field"
                    value={createTurno}
                    onChange={(e) => setCreateTurno(e.target.value as TurnoType)}
                  >
                    {VALID_TURNOS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.35rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setShowCreateModal(false)}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  Confirmar alta de expediente
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 2: EDITAR CAMPOS AUTORIZADOS (F.4.3)                          */}
      {/* =================================================================== */}
      {editStudentId && editDetailRes?.data && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-student-title"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            zIndex: 1200,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '0.75rem',
          }}
        >
          <div
            className="admin-modal-card"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              width: '100%',
              maxWidth: '580px',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '1.15rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.85rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
              <h3 id="edit-student-title" style={{ margin: 0, fontSize: '1.05rem', color: 'var(--header-title-color)' }}>
                Editar datos autorizados del alumno
              </h3>
              <button
                type="button"
                aria-label="Cerrar modal"
                className="btn btn-secondary btn-sm"
                onClick={() => setEditStudentId(null)}
              >
                <X size={15} />
              </button>
            </div>

            <div
              style={{
                padding: '0.65rem 0.8rem',
                borderRadius: '6px',
                backgroundColor: 'var(--bg-alt)',
                border: '1px solid var(--border-color)',
                fontSize: '0.79rem',
                color: 'var(--text-secondary)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.25rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 700, color: 'var(--text-main)' }}>
                <Lock size={13} aria-hidden="true" />
                <span>Campos protegidos (solo lectura)</span>
              </div>
              <div>
                ID interno: <code>{editDetailRes.data.student.id}</code> · Identificador:{' '}
                <code>{editDetailRes.data.student.boleta}</code> · Correo:{' '}
                <code>{editDetailRes.data.student.correo}</code> · Registro:{' '}
                <code>{editDetailRes.data.student.fechaRegistro}</code>
              </div>
            </div>

            {editError && (
              <div
                role="alert"
                style={{
                  padding: '0.65rem 0.8rem',
                  borderRadius: '6px',
                  backgroundColor: 'var(--color-danger-bg)',
                  color: 'var(--color-danger)',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                }}
              >
                {editError}
              </div>
            )}

            <form onSubmit={handleEditSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
              <div>
                <label htmlFor="edit-stu-nombre" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                  Nombre completo
                </label>
                <input
                  id="edit-stu-nombre"
                  className="input-field"
                  value={editNombre}
                  onChange={(e) => setEditNombre(e.target.value)}
                  required
                />
              </div>

              <div>
                <label htmlFor="edit-stu-tel" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                  Teléfono (10 dígitos)
                </label>
                <input
                  id="edit-stu-tel"
                  className="input-field"
                  value={editTelefono}
                  onChange={(e) => setEditTelefono(e.target.value)}
                  required
                />
              </div>

              {editDetailRes.data.student.tipoAspirante === 'INTERNO_IPN' ? (
                <>
                  <div>
                    <label htmlFor="edit-stu-carrera" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                      Programa académico IPN
                    </label>
                    <select
                      id="edit-stu-carrera"
                      className="input-field"
                      value={editCarrera}
                      onChange={(e) => setEditCarrera(e.target.value as CareerUPIICSA)}
                    >
                      {IPN_CAREERS.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', gap: '0.6rem' }}>
                    <div>
                      <label htmlFor="edit-stu-unidad" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                        Unidad académica
                      </label>
                      <input
                        id="edit-stu-unidad"
                        className="input-field"
                        value={editUnidad}
                        onChange={(e) => setEditUnidad(e.target.value)}
                      />
                    </div>
                    <div>
                      <label htmlFor="edit-stu-sem" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                        Semestre
                      </label>
                      <input
                        id="edit-stu-sem"
                        type="number"
                        min={1}
                        max={12}
                        className="input-field"
                        value={editSemestre}
                        onChange={(e) => setEditSemestre(e.target.value)}
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div>
                  <label htmlFor="edit-stu-inst" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                    Institución de procedencia
                  </label>
                  <input
                    id="edit-stu-inst"
                    className="input-field"
                    value={editInstitucion}
                    onChange={(e) => setEditInstitucion(e.target.value)}
                    required
                  />
                </div>
              )}

              <div>
                <label htmlFor="edit-stu-turno" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                  Turno
                </label>
                <select
                  id="edit-stu-turno"
                  className="input-field"
                  value={editTurno}
                  onChange={(e) => setEditTurno(e.target.value as TurnoType)}
                >
                  {VALID_TURNOS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.25rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setEditStudentId(null)}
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

      {/* =================================================================== */}
      {/* MODAL 3: DETALLE Y EXPEDIENTE ADMINISTRATIVO CONSOLIDADO (F.4.3/9)  */}
      {/* =================================================================== */}
      {detailStudentId && detailData && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="detail-student-title"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.58)',
            zIndex: 1150,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '0.75rem',
          }}
        >
          <div
            className="admin-modal-card"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              width: '100%',
              maxWidth: '860px',
              maxHeight: '92vh',
              overflowY: 'auto',
              padding: '1.15rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '1rem',
            }}
          >
            {/* Cabecera */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.6rem', flexWrap: 'wrap' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <h3 id="detail-student-title" style={{ margin: 0, fontSize: '1.12rem', color: 'var(--header-title-color)' }}>
                    {detailData.student.nombreCompleto}
                  </h3>
                  <StudentAdminStatusBadge estado={detailData.estadoAdministrativo} />
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                  Expediente administrativo consolidado · ID <code>{detailData.student.id}</code> ·{' '}
                  Identificador <code>{detailData.student.boleta}</code>
                </div>
              </div>
              <button
                type="button"
                aria-label="Cerrar expediente"
                className="btn btn-secondary btn-sm"
                onClick={() => setDetailStudentId(null)}
              >
                <X size={15} />
              </button>
            </div>

            {/* Secciones 1–4: Datos generales, institucionales, contacto y estado administrativo */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
                gap: '0.7rem',
              }}
            >
              <section style={{ padding: '0.75rem', borderRadius: '8px', backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', fontSize: '0.8rem' }}>
                <div style={{ fontWeight: 700, marginBottom: '0.35rem', color: 'var(--header-title-color)' }}>
                  1. Datos generales
                </div>
                <div><strong>ID interno:</strong> <code>{detailData.student.id}</code></div>
                <div><strong>Identificador:</strong> <code>{detailData.student.boleta}</code></div>
                {detailData.student.rfc && <div><strong>RFC:</strong> {detailData.student.rfc}</div>}
                <div><strong>Fecha de registro:</strong> {detailData.student.fechaRegistro}</div>
              </section>

              <section style={{ padding: '0.75rem', borderRadius: '8px', backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', fontSize: '0.8rem' }}>
                <div style={{ fontWeight: 700, marginBottom: '0.35rem', color: 'var(--header-title-color)' }}>
                  2. Información institucional
                </div>
                <div><strong>Tipo:</strong> {detailData.student.tipoAspirante === 'INTERNO_IPN' ? 'Comunidad IPN' : 'Público externo'}</div>
                <div><strong>Programa:</strong> {detailData.student.carrera}</div>
                <div><strong>Procedencia:</strong> {detailData.student.institucionProcedencia || detailData.student.unidadAcademica || 'No especificada'}</div>
                <div><strong>Turno:</strong> {detailData.student.turno}{detailData.student.semestre ? ` · Semestre ${detailData.student.semestre}` : ''}</div>
              </section>

              <section style={{ padding: '0.75rem', borderRadius: '8px', backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', fontSize: '0.8rem' }}>
                <div style={{ fontWeight: 700, marginBottom: '0.35rem', color: 'var(--header-title-color)' }}>
                  3. Información de contacto
                </div>
                <div style={{ overflowWrap: 'anywhere' }}><strong>Correo:</strong> {detailData.student.correo}</div>
                <div><strong>Teléfono:</strong> {detailData.student.telefono || 'No registrado'}</div>
              </section>

              <section style={{ padding: '0.75rem', borderRadius: '8px', backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', fontSize: '0.8rem' }}>
                <div style={{ fontWeight: 700, marginBottom: '0.35rem', color: 'var(--header-title-color)' }}>
                  4. Estado administrativo y acceso
                </div>
                <div><strong>Estado:</strong> {detailData.estadoLabel}</div>
                {detailData.student.motivoBaja && (
                  <div><strong>Último motivo:</strong> {detailData.student.motivoBaja}</div>
                )}
                <div style={{ marginTop: '0.3rem', fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                  {detailData.cuentaAccesoNotice}
                </div>
              </section>
            </div>

            {/* Acciones de ciclo de vida desde el expediente */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', alignItems: 'center' }}>
              {detailData.estadoAdministrativo === 'ACTIVO' && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ color: 'var(--color-warning)' }}
                  onClick={() => openLifecycleModal(detailData.student.id, 'TEMP_WITHDRAW')}
                >
                  Dar de baja temporalmente
                </button>
              )}
              {detailData.estadoAdministrativo === 'BAJA_TEMPORAL' && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ color: 'var(--color-success)' }}
                  onClick={() => openLifecycleModal(detailData.student.id, 'REACTIVATE')}
                >
                  Reactivar alumno
                </button>
              )}
              {detailData.estadoAdministrativo !== 'BAJA_DEFINITIVA' && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ color: 'var(--color-danger)' }}
                  onClick={() => openLifecycleModal(detailData.student.id, 'PERM_WITHDRAW')}
                >
                  Dar de baja definitivamente (lógica)
                </button>
              )}
            </div>

            {/* Sección 5: Solicitudes de prerregistro */}
            <section style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              <h4 style={{ margin: 0, fontSize: '0.92rem', color: 'var(--header-title-color)' }}>
                5. Solicitudes de prerregistro ({detailData.requests.length})
              </h4>
              {detailData.requests.length === 0 ? (
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Sin solicitudes de prerregistro registradas.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                  {detailData.requests.map((req) => (
                    <div
                      key={req.id}
                      style={{
                        padding: '0.55rem 0.75rem',
                        borderRadius: '6px',
                        backgroundColor: 'var(--bg-alt)',
                        border: '1px solid var(--border-color)',
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.5rem',
                        fontSize: '0.8rem',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <strong>{req.folio}</strong> · {req.cursoNombre} ({req.nivel})
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                          Registrada: {formatDateOnlyMexicoCity(req.fechaRegistro)}
                          {req.inscripcionId ? ` · Inscripción vinculada: ${req.inscripcionId}` : ''}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <RequestStatusBadge estado={req.estado} />
                        {onInspectRequest && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => onInspectRequest(req.id)}
                          >
                            Ver solicitud
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Sección 6: Inscripciones activas (con acción Dar de baja inscripción) */}
            <section style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              <h4 style={{ margin: 0, fontSize: '0.92rem', color: 'var(--header-title-color)' }}>
                6. Inscripciones académicas activas ({detailData.activeEnrollments.length})
              </h4>
              {detailData.activeEnrollments.length === 0 ? (
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Sin inscripciones académicas activas.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                  {detailData.activeEnrollments.map((row) => {
                    const stCfg = ENROLLMENT_STATUS_BADGE[row.enrollment.estado];
                    return (
                      <div
                        key={row.enrollment.id}
                        style={{
                          padding: '0.65rem 0.75rem',
                          borderRadius: '6px',
                          backgroundColor: 'var(--bg-alt)',
                          border: '1px solid var(--border-color)',
                          display: 'flex',
                          flexWrap: 'wrap',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '0.5rem',
                          fontSize: '0.8rem',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <strong>{row.enrollment.actividadNombre}</strong> · Grupo{' '}
                          <code>{row.enrollment.grupo}</code>
                          <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                            ID: <code>{row.enrollment.id}</code> · Folio: {row.enrollment.folio} ·
                            Asistencia: <strong>{row.attendanceDisplay}</strong>
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                          <StatusBadge label={stCfg.label} tone={stCfg.tone} />
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={!row.canWithdraw}
                            title={row.withdrawBlockReason || 'Dar de baja esta inscripción académica'}
                            style={{ color: row.canWithdraw ? 'var(--color-danger)' : undefined }}
                            onClick={() => openWithdrawEnrollmentModal(row)}
                          >
                            Dar de baja inscripción
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Sección 7: Inscripciones históricas y dadas de baja */}
            <section style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              <h4 style={{ margin: 0, fontSize: '0.92rem', color: 'var(--header-title-color)' }}>
                7. Inscripciones históricas y dadas de baja (
                {detailData.historicalEnrollments.length + detailData.cancelledEnrollments.length})
              </h4>
              {detailData.historicalEnrollments.length + detailData.cancelledEnrollments.length ===
              0 ? (
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Sin inscripciones históricas ni dadas de baja.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                  {[...detailData.historicalEnrollments, ...detailData.cancelledEnrollments].map(
                    (row) => {
                      const stCfg = ENROLLMENT_STATUS_BADGE[row.enrollment.estado];
                      return (
                        <div
                          key={row.enrollment.id}
                          style={{
                            padding: '0.55rem 0.75rem',
                            borderRadius: '6px',
                            backgroundColor: 'var(--bg-alt)',
                            border: '1px solid var(--border-color)',
                            display: 'flex',
                            flexWrap: 'wrap',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '0.45rem',
                            fontSize: '0.79rem',
                          }}
                        >
                          <div>
                            <strong>{row.enrollment.actividadNombre}</strong> · Grupo{' '}
                            <code>{row.enrollment.grupo}</code>
                            <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                              Folio: {row.enrollment.folio} · Asistencia: {row.attendanceDisplay}
                              {row.enrollment.evaluacion?.calificacionFinal !== undefined
                                ? ` · Calificación: ${row.enrollment.evaluacion.calificacionFinal}`
                                : ''}
                              {row.enrollment.motivoCancelacion
                                ? ` · Motivo baja: ${row.enrollment.motivoCancelacion}`
                                : ''}
                            </div>
                          </div>
                          <StatusBadge label={stCfg.label} tone={stCfg.tone} />
                        </div>
                      );
                    }
                  )}
                </div>
              )}
            </section>

            {/* Sección 8: Documentación y comprobantes (F.4.9) */}
            <section style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              <h4 style={{ margin: 0, fontSize: '0.92rem', color: 'var(--header-title-color)' }}>
                8. Documentación y comprobantes disponibles ({detailData.documentsAndPayments.length})
              </h4>
              <div
                style={{
                  fontSize: '0.76rem',
                  color: 'var(--text-secondary)',
                  padding: '0.5rem 0.7rem',
                  borderRadius: '6px',
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px dashed var(--border-color)',
                }}
              >
                <FileText size={13} style={{ verticalAlign: 'middle', marginRight: '0.35rem' }} />
                En <code>DEMO_ISOLATED</code> se muestran únicamente metadatos locales asociados a
                las solicitudes existentes; no constituyen archivos almacenados ni recuperables
                desde Supabase Storage ni emisión oficial de constancias.
              </div>
              {detailData.documentsAndPayments.length === 0 ? (
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Sin registros documentales ni comprobantes asociados.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                  {detailData.documentsAndPayments.map((doc) => (
                    <div
                      key={doc.requestId}
                      style={{
                        padding: '0.55rem 0.75rem',
                        borderRadius: '6px',
                        backgroundColor: 'var(--bg-alt)',
                        border: '1px solid var(--border-color)',
                        fontSize: '0.79rem',
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'space-between',
                        gap: '0.5rem',
                      }}
                    >
                      <div>
                        <strong>{doc.folio}</strong> · Ref. bancaria: <code>{doc.referenciaPago}</code> ·{' '}
                        Monto: ${doc.montoPago.toFixed(2)} MXN
                      </div>
                      <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                        <DocumentAvailabilityBadge status={doc.documentInfo.availabilityStatus} />
                        <PaymentValidationBadge status={doc.paymentInfo.validationStatus} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Sección 9: Historial de operaciones administrativas */}
            <section style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              <h4 style={{ margin: 0, fontSize: '0.92rem', color: 'var(--header-title-color)' }}>
                9. Historial de operaciones administrativas ({detailData.auditHistory.length})
              </h4>
              {detailData.auditHistory.length === 0 ? (
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Sin eventos administrativos registrados para este expediente.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                  {detailData.auditHistory.slice(0, 10).map((log) => (
                    <div
                      key={log.id}
                      style={{
                        padding: '0.5rem 0.7rem',
                        borderRadius: '6px',
                        backgroundColor: 'var(--bg-alt)',
                        border: '1px solid var(--border-color)',
                        fontSize: '0.77rem',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <strong>{log.accion}</strong>
                        <span style={{ color: 'var(--text-muted)' }}>
                          {formatDateTimeMexicoCity(log.timestamp)}
                        </span>
                      </div>
                      <div style={{ color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
                        {log.detalles}
                      </div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                        Operador: {log.usuario} ({log.rol})
                        {log.motivo ? ` · Motivo: ${log.motivo}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 4: BAJA TEMPORAL / BAJA DEFINITIVA LÓGICA / REACTIVACIÓN      */}
      {/* =================================================================== */}
      {lifecycleModal && lifecycleDetailRes?.data && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="lifecycle-modal-title"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.6)',
            zIndex: 1250,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '0.75rem',
          }}
        >
          <div
            className="admin-modal-card"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              width: '100%',
              maxWidth: '580px',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '1.15rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.85rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
              <h3 id="lifecycle-modal-title" style={{ margin: 0, fontSize: '1.05rem', color: 'var(--header-title-color)' }}>
                {lifecycleModal.mode === 'TEMP_WITHDRAW'
                  ? 'Dar de baja temporalmente'
                  : lifecycleModal.mode === 'PERM_WITHDRAW'
                  ? 'Dar de baja definitivamente (baja lógica)'
                  : 'Reactivar expediente del alumno'}
              </h3>
              <button
                type="button"
                aria-label="Cerrar modal"
                className="btn btn-secondary btn-sm"
                onClick={() => setLifecycleModal(null)}
              >
                <X size={15} />
              </button>
            </div>

            <div style={{ fontSize: '0.83rem', color: 'var(--text-main)' }}>
              <strong>{lifecycleDetailRes.data.student.nombreCompleto}</strong> (
              <code>{lifecycleDetailRes.data.student.boleta}</code>) · Estado actual:{' '}
              <strong>{lifecycleDetailRes.data.estadoLabel}</strong>
            </div>

            {/* Dependencias previas (F.4.5 / F.4.6) */}
            {lifecycleModal.mode !== 'REACTIVATE' && (
              <div
                style={{
                  padding: '0.75rem',
                  borderRadius: '8px',
                  backgroundColor: lifecycleDetailRes.data.dependencies.canWithdraw
                    ? 'var(--bg-alt)'
                    : 'var(--color-danger-bg)',
                  border: `1px solid ${
                    lifecycleDetailRes.data.dependencies.canWithdraw
                      ? 'var(--border-color)'
                      : 'var(--color-danger)'
                  }`,
                  fontSize: '0.8rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.35rem',
                }}
              >
                <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <ShieldAlert size={15} aria-hidden="true" />
                  <span>Resumen de dependencias y consecuencias</span>
                </div>
                <div>
                  Solicitudes activas: <strong>{lifecycleDetailRes.data.dependencies.activeRequests.length}</strong> ·
                  Inscripciones activas: <strong>{lifecycleDetailRes.data.dependencies.activeEnrollments.length}</strong>
                </div>
                {!lifecycleDetailRes.data.dependencies.canWithdraw ? (
                  lifecycleDetailRes.data.dependencies.blockingReasons.map((reason, idx) => (
                    <div key={idx} style={{ color: 'var(--color-danger)', fontWeight: 600 }}>
                      • {reason}
                    </div>
                  ))
                ) : (
                  <div style={{ color: 'var(--text-secondary)' }}>
                    {lifecycleModal.mode === 'PERM_WITHDRAW'
                      ? 'La baja definitiva es estrictamente lógica: conserva el expediente, historial, calificaciones, asistencias, solicitudes, documentos y bitácora. No elimina datos personales, no libera cupos y su reactivación queda bloqueada hasta política institucional autorizada.'
                      : 'La baja temporal conserva expediente, historial, solicitudes y documentos; bloquea nuevas solicitudes y confirmaciones sin cancelar inscripciones ni liberar cupos automáticamente.'}
                  </div>
                )}
              </div>
            )}

            {lifecycleModal.mode === 'REACTIVATE' && (
              <div
                style={{
                  padding: '0.75rem',
                  borderRadius: '8px',
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  fontSize: '0.8rem',
                  color: 'var(--text-secondary)',
                }}
              >
                La reactivación restablece el estado administrativo <strong>ACTIVO</strong>{' '}
                conservando identificador e historial. No restaura inscripciones canceladas, no
                reserva cupos ni reactiva credenciales externas.
              </div>
            )}

            {lifecycleError && (
              <div
                role="alert"
                style={{
                  padding: '0.65rem 0.8rem',
                  borderRadius: '6px',
                  backgroundColor: 'var(--color-danger-bg)',
                  color: 'var(--color-danger)',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                }}
              >
                {lifecycleError}
              </div>
            )}

            <form onSubmit={handleLifecycleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div>
                <label htmlFor="lifecycle-motivo" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                  Motivo obligatorio (mínimo 5 caracteres) *
                </label>
                <textarea
                  id="lifecycle-motivo"
                  className="input-field"
                  rows={2}
                  value={lifecycleMotivo}
                  onChange={(e) => setLifecycleMotivo(e.target.value)}
                  placeholder="Describe el motivo administrativo..."
                  required
                />
              </div>

              <div>
                <label htmlFor="lifecycle-obs" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                  Observaciones (opcional)
                </label>
                <input
                  id="lifecycle-obs"
                  className="input-field"
                  value={lifecycleObs}
                  onChange={(e) => setLifecycleObs(e.target.value)}
                  placeholder="Observaciones adicionales..."
                />
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '0.55rem',
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={lifecycleConfirmed}
                  onChange={(e) => setLifecycleConfirmed(e.target.checked)}
                  style={{ width: '16px', height: '16px', flexShrink: 0, marginTop: '2px' }}
                />
                <span>
                  Confirmo explícitamente esta operación administrativa y he revisado sus
                  consecuencias.
                </span>
              </label>

              {lifecycleModal.mode === 'PERM_WITHDRAW' && (
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '0.55rem',
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                    color: 'var(--color-danger)',
                    fontWeight: 600,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={lifecycleConfirmedIrreversible}
                    onChange={(e) => setLifecycleConfirmedIrreversible(e.target.checked)}
                    style={{ width: '16px', height: '16px', flexShrink: 0, marginTop: '2px' }}
                  />
                  <span>
                    Confirmación reforzada: comprendo que la baja definitiva es lógica (conserva el
                    expediente histórico) y que su reactivación permanecerá bloqueada.
                  </span>
                </label>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setLifecycleModal(null)}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={
                    lifecycleModal.mode !== 'REACTIVATE' &&
                    !lifecycleDetailRes.data.dependencies.canWithdraw
                  }
                >
                  {lifecycleModal.mode === 'TEMP_WITHDRAW'
                    ? 'Aplicar baja temporal'
                    : lifecycleModal.mode === 'PERM_WITHDRAW'
                    ? 'Aplicar baja definitiva lógica'
                    : 'Confirmar reactivación'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 5: BAJA ACADÉMICA INDIVIDUAL DE INSCRIPCIÓN (F.4.8)           */}
      {/* =================================================================== */}
      {withdrawEnrollmentTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="withdraw-enr-title"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.62)',
            zIndex: 1300,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '0.75rem',
          }}
        >
          <div
            className="admin-modal-card"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              width: '100%',
              maxWidth: '540px',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '1.15rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.85rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
              <h3 id="withdraw-enr-title" style={{ margin: 0, fontSize: '1.05rem', color: 'var(--header-title-color)' }}>
                Dar de baja inscripción académica
              </h3>
              <button
                type="button"
                aria-label="Cerrar modal"
                className="btn btn-secondary btn-sm"
                onClick={() => setWithdrawEnrollmentTarget(null)}
              >
                <X size={15} />
              </button>
            </div>

            <div
              style={{
                padding: '0.75rem',
                borderRadius: '8px',
                backgroundColor: 'var(--color-warning-bg)',
                border: '1px solid var(--color-warning)',
                fontSize: '0.8rem',
                display: 'flex',
                gap: '0.5rem',
                alignItems: 'flex-start',
              }}
            >
              <AlertTriangle size={16} color="var(--color-warning)" style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                Se aplicará baja académica a la inscripción{' '}
                <code>{withdrawEnrollmentTarget.enrollment.id}</code> (
                <strong>{withdrawEnrollmentTarget.enrollment.actividadNombre}</strong> · grupo{' '}
                <code>{withdrawEnrollmentTarget.enrollment.grupo}</code>). Se liberará exactamente{' '}
                <strong>1 cupo</strong> cuando corresponda, la solicitud administrativa original
                conservará su trazabilidad y no podrá reutilizarse automáticamente.
              </div>
            </div>

            {enrWithdrawError && (
              <div
                role="alert"
                style={{
                  padding: '0.65rem 0.8rem',
                  borderRadius: '6px',
                  backgroundColor: 'var(--color-danger-bg)',
                  color: 'var(--color-danger)',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                }}
              >
                {enrWithdrawError}
              </div>
            )}

            <form onSubmit={handleWithdrawEnrollmentSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div>
                <label htmlFor="enr-withdraw-motivo" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                  Motivo obligatorio de la baja académica *
                </label>
                <textarea
                  id="enr-withdraw-motivo"
                  className="input-field"
                  rows={2}
                  value={enrWithdrawMotivo}
                  onChange={(e) => setEnrWithdrawMotivo(e.target.value)}
                  placeholder="Describe el motivo de la baja académica..."
                  required
                />
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '0.55rem',
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={enrWithdrawConfirmed}
                  onChange={(e) => setEnrWithdrawConfirmed(e.target.checked)}
                  style={{ width: '16px', height: '16px', flexShrink: 0, marginTop: '2px' }}
                />
                <span>
                  Confirmo la baja académica de esta inscripción y la liberación de 1 cupo en el
                  grupo correspondiente.
                </span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setWithdrawEnrollmentTarget(null)}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  Confirmar baja académica
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
