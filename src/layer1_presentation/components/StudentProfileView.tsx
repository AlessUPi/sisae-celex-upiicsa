import React, { useState, useEffect } from 'react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { 
  User, 
  Lock, 
  Save, 
  CheckCircle2, 
  AlertCircle, 
  KeyRound, 
  ShieldCheck, 
  Mail, 
  Building2, 
  Info, 
  X
} from 'lucide-react';
import type { AuthSession, Student } from '../../types';
import { isSupabaseAuthMode } from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { RemoteStudentPendingViews } from './RemoteStudentPendingViews';
import {
  getStudentAdminStatusLabel,
  resolveStudentAdminStatus,
} from '../../layer2_business/studentLifecycleRules';
import {
  formatStudentSemesterDisplay,
  formatStudentTurnoDisplay,
} from '../../layer2_business/studentAcademicProfileRules';

interface StudentProfileViewProps {
  session: AuthSession;
  onRefreshData?: () => void;
  onNavigateTab?: (tab: string) => void;
}

export const StudentProfileView: React.FC<StudentProfileViewProps> = ({
  session,
  onRefreshData,
  onNavigateTab: _onNavigateTab
}) => {
  const [student, setStudent] = useState<Student | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Campos editables de contacto
  const [correo, setCorreo] = useState<string>('');
  const [telefono, setTelefono] = useState<string>('');

  // Modal informativo de cambio de contraseña
  const [showPasswordModal, setShowPasswordModal] = useState<boolean>(false);
  useBodyScrollLock(showPasswordModal);

  const isRemoteStudentSession =
    isSupabaseAuthMode() &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.isAuthenticated &&
    session.user !== null &&
    session.user.rol === 'ALUMNO';

  useEffect(() => {
    if (isRemoteStudentSession) return;
    loadProfile();
  }, [session, isRemoteStudentSession]);

  if (isRemoteStudentSession) {
    return (
      <RemoteStudentPendingViews
        session={session}
        activeTab="perfil"
        onNavigate={(tab) => _onNavigateTab?.(tab)}
      />
    );
  }

  const loadProfile = () => {
    setLoading(true);
    setErrorMsg(null);

    if (!session.isAuthenticated || !session.user) {
      setErrorMsg('No se detectó una sesión activa. Inicia sesión para consultar tu información.');
      setLoading(false);
      return;
    }

    const identifier = session.user.identificador || session.user.id;
    const res = authService.getStudentProfile(identifier);

    if (res.success && res.student) {
      setStudent(res.student);
      setCorreo(res.student.correo || session.user.correo || '');
      setTelefono(res.student.telefono || session.user.telefono || '');
    } else {
      setErrorMsg(res.error || 'No se pudo cargar la información del perfil del alumno.');
    }
    setLoading(false);
  };

  const handleSaveContact = (e: React.FormEvent) => {
    e.preventDefault();
    if (!student) return;

    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const res = authService.updateStudentContact(student.id, {
      correo,
      telefono
    });

    setSaving(false);

    if (res.success && res.student) {
      setStudent(res.student);
      setSuccessMsg('Información de contacto actualizada correctamente y guardada en el sistema.');
      if (onRefreshData) onRefreshData();
      setTimeout(() => setSuccessMsg(null), 5000);
    } else {
      setErrorMsg(res.message);
    }
  };

  if (loading) {
    return (
      <div style={{
        padding: '3rem 1.5rem',
        textAlign: 'center',
        backgroundColor: 'var(--bg-card)',
        borderRadius: '8px',
        border: '1px solid var(--border-color)',
        color: 'var(--text-secondary)'
      }}>
        <div style={{ fontSize: '1rem', fontWeight: 600 }}>Cargando información del perfil...</div>
      </div>
    );
  }

  if (errorMsg && !student) {
    return (
      <div style={{
        padding: '2.5rem',
        backgroundColor: 'var(--bg-card)',
        borderRadius: '8px',
        border: '1px solid var(--border-color)',
        textAlign: 'center'
      }}>
        <AlertCircle size={36} color="var(--color-danger, #ef4444)" style={{ margin: '0 auto 1rem' }} />
        <h3 style={{ fontSize: '1.2rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.5rem' }}>
          No fue posible acceder al perfil
        </h3>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', maxWidth: '480px', margin: '0 auto 1.5rem' }}>
          {errorMsg}
        </p>
        <button onClick={loadProfile} className="btn btn-primary btn-sm">
          Reintentar consulta
        </button>
      </div>
    );
  }

  const isExterno = (student?.tipoAspirante || session.user?.tipoAspirante) === 'EXTERNO';

  // Datos dinámicos vinculados a la identidad autenticada
  const nombreCompleto = student?.nombreCompleto || session.user?.nombre || '';
  const boletaOIdentificador = isExterno
    ? (student?.rfc || student?.boleta || session.user?.rfc || session.user?.identificador || '')
    : (student?.boleta || session.user?.identificador || '');
  const tipoAlumno = isExterno ? 'Público Externo' : 'Comunidad IPN';
  const unidadAcademica = student?.unidadAcademica || session.user?.unidadAcademica || (isExterno ? 'CELEX UPIICSA' : 'UPIICSA');
  const programaAcademico = student?.carrera || session.user?.carrera || '';
  const studentAdminStatus = resolveStudentAdminStatus(student);
  const studentAdminStatusLabel = getStudentAdminStatusLabel(studentAdminStatus);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
      {/* 1. Título y Subtítulo de Sección (La ruta de navegación se gestiona en la vista institucional unificada) */}
      <div>
        <h2 style={{ fontSize: '1.65rem', fontWeight: 800, color: 'var(--text-main)', margin: 0, letterSpacing: '-0.01em' }}>
          Mi perfil
        </h2>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', margin: '0.35rem 0 0 0' }}>
          Consulta y administra tu información personal e institucional.
        </p>
      </div>

      {/* 2. Encabezado de Perfil: Avatar + Datos Generales */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: '1.25rem',
        padding: '1.25rem 1.5rem',
        backgroundColor: 'var(--bg-card)',
        borderRadius: '10px',
        border: '1px solid var(--border-color)',
        boxShadow: 'var(--shadow-sm)'
      }}>
        {/* Avatar */}
        <div style={{
          width: '56px',
          height: '56px',
          borderRadius: '50%',
          backgroundColor: 'var(--ipn-guinda)',
          color: '#ffffff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          boxShadow: '0 2px 8px rgba(89, 21, 46, 0.3)',
          fontWeight: 800,
          fontSize: '1.2rem'
        }}>
          {nombreCompleto ? nombreCompleto.charAt(0).toUpperCase() : <User size={28} />}
        </div>

        {/* Info */}
        <div style={{ flexGrow: 1, minWidth: 0 }}>
          <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--text-main)', margin: 0, lineHeight: 1.25 }}>
            {nombreCompleto || (
              <span style={{ color: 'var(--text-muted)', fontStyle: 'italic', fontSize: '1rem' }}>
                Nombre no registrado en el sistema
              </span>
            )}
          </h3>
          <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
            {isExterno ? 'Público Externo · Registro CELEX' : 'Comunidad IPN · Alumno Oficial'}
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', marginTop: '0.4rem', flexWrap: 'wrap' }}>
            <span style={{
              fontSize: '0.72rem',
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: '12px',
              backgroundColor:
                studentAdminStatus === 'ACTIVO'
                  ? 'var(--color-success-bg)'
                  : studentAdminStatus === 'BAJA_TEMPORAL'
                  ? 'var(--color-warning-bg)'
                  : 'var(--color-danger-bg)',
              color:
                studentAdminStatus === 'ACTIVO'
                  ? 'var(--color-success)'
                  : studentAdminStatus === 'BAJA_TEMPORAL'
                  ? 'var(--color-warning)'
                  : 'var(--color-danger)',
              border: '1px solid var(--border-color)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px'
            }}>
              <CheckCircle2 size={12} />
              <span>Expediente: {studentAdminStatusLabel}</span>
            </span>
          </div>
        </div>
      </div>

      {/* 3. Tarjeta 1: Información Institucional (Solo lectura, datos dinámicos) */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        borderRadius: '10px',
        border: '1px solid var(--border-color)',
        padding: '1.5rem',
        boxShadow: 'var(--shadow-sm)'
      }}>
        <div style={{
          fontSize: '1.05rem',
          fontWeight: 700,
          color: 'var(--header-sub-guinda)',
          marginBottom: '1.25rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem'
        }}>
          <Building2 size={18} />
          <span>Información institucional</span>
        </div>

        {!isExterno ? (
          <div className="form-row-2col" style={{ marginBottom: '1.25rem' }}>
            {/* Boleta */}
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Número de boleta
              </label>
              <input
                type="text"
                className="input-field"
                value={boletaOIdentificador || 'Boleta no registrada'}
                disabled
                readOnly
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  opacity: 0.85,
                  cursor: 'not-allowed',
                  color: boletaOIdentificador ? 'inherit' : 'var(--text-muted)'
                }}
              />
              {!boletaOIdentificador && (
                <div style={{ fontSize: '0.75rem', color: 'var(--header-sub-oro)', marginTop: '0.35rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <Info size={13} />
                  <span>Sin número de boleta registrado en el expediente.</span>
                </div>
              )}
            </div>

            {/* Tipo de alumno */}
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Tipo de alumno
              </label>
              <input
                type="text"
                className="input-field"
                value={tipoAlumno}
                disabled
                readOnly
                style={{ backgroundColor: 'var(--bg-alt)', opacity: 0.85, cursor: 'not-allowed' }}
              />
            </div>

            {/* Unidad Académica */}
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Unidad académica
              </label>
              <input
                type="text"
                className="input-field"
                value={unidadAcademica || 'Unidad académica no registrada'}
                disabled
                readOnly
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  opacity: 0.85,
                  cursor: 'not-allowed',
                  color: unidadAcademica ? 'inherit' : 'var(--text-muted)'
                }}
              />
              {!unidadAcademica && (
                <div style={{ fontSize: '0.75rem', color: 'var(--header-sub-oro)', marginTop: '0.35rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <Info size={13} />
                  <span>Sin unidad académica registrada en el expediente escolar.</span>
                </div>
              )}
            </div>

            {/* Programa Académico */}
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Programa académico
              </label>
              <input
                type="text"
                className="input-field"
                value={programaAcademico || 'Programa académico no asignado'}
                disabled
                readOnly
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  opacity: 0.85,
                  cursor: 'not-allowed',
                  color: programaAcademico ? 'inherit' : 'var(--text-muted)'
                }}
              />
              {!programaAcademico && (
                <div style={{ fontSize: '0.75rem', color: 'var(--header-sub-oro)', marginTop: '0.35rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <Info size={13} />
                  <span>Sin programa académico registrado. Consulta con control escolar para actualizar tu expediente.</span>
                </div>
              )}
            </div>

            {/* Semestre / Situación */}
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Semestre / Situación
              </label>
              <input
                type="text"
                className="input-field"
                value={formatStudentSemesterDisplay({
                  tipoAspirante: 'INTERNO_IPN',
                  semestre: student?.semestre ?? session.user?.semestre ?? null,
                  estadoAdministrativo: studentAdminStatus,
                })}
                disabled
                readOnly
                style={{ backgroundColor: 'var(--bg-alt)', opacity: 0.85, cursor: 'not-allowed' }}
              />
            </div>

            {/* Turno */}
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Turno escolar
              </label>
              <input
                type="text"
                className="input-field"
                value={formatStudentTurnoDisplay({
                  tipoAspirante: 'INTERNO_IPN',
                  turno: student?.turno ?? session.user?.turno ?? null,
                })}
                disabled
                readOnly
                style={{ backgroundColor: 'var(--bg-alt)', opacity: 0.85, cursor: 'not-allowed' }}
              />
            </div>
          </div>
        ) : (
          <div className="form-row-2col" style={{ marginBottom: '1.25rem' }}>
            {/* RFC / Identificador */}
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Identificador / RFC oficial
              </label>
              <input
                type="text"
                className="input-field"
                value={boletaOIdentificador || 'RFC no registrado'}
                disabled
                readOnly
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  opacity: 0.85,
                  cursor: 'not-allowed',
                  color: boletaOIdentificador ? 'inherit' : 'var(--text-muted)'
                }}
              />
              {!boletaOIdentificador && (
                <div style={{ fontSize: '0.75rem', color: 'var(--header-sub-oro)', marginTop: '0.35rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <Info size={13} />
                  <span>Sin identificador oficial registrado.</span>
                </div>
              )}
            </div>

            {/* Tipo de alumno */}
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Tipo de alumno
              </label>
              <input
                type="text"
                className="input-field"
                value={tipoAlumno}
                disabled
                readOnly
                style={{ backgroundColor: 'var(--bg-alt)', opacity: 0.85, cursor: 'not-allowed' }}
              />
            </div>

            {/* Modalidad / Adscripción */}
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Adscripción del programa
              </label>
              <input
                type="text"
                className="input-field"
                value={unidadAcademica || 'Centro de Lenguas Extranjeras (CELEX UPIICSA)'}
                disabled
                readOnly
                style={{ backgroundColor: 'var(--bg-alt)', opacity: 0.85, cursor: 'not-allowed' }}
              />
            </div>
          </div>
        )}

        {/* Nota institucional de solo lectura */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          fontSize: '0.8rem',
          color: 'var(--text-muted)',
          backgroundColor: 'var(--bg-alt)',
          padding: '0.65rem 0.85rem',
          borderRadius: '6px',
          border: '1px solid var(--border-color)'
        }}>
          <Lock size={14} color="var(--text-muted)" style={{ flexShrink: 0 }} />
          <span>Los datos institucionales requieren autorización para modificarse.</span>
        </div>
      </div>

      {/* 5. Tarjeta 2: Información de Contacto (Editable) */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        borderRadius: '10px',
        border: '1px solid var(--border-color)',
        padding: '1.5rem',
        boxShadow: 'var(--shadow-sm)'
      }}>
        <div style={{
          fontSize: '1.05rem',
          fontWeight: 700,
          color: 'var(--header-sub-guinda)',
          marginBottom: '1.25rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem'
        }}>
          <Mail size={18} />
          <span>Información de contacto</span>
        </div>

        {/* Mensaje de Confirmación de Guardado */}
        {successMsg && (
          <div style={{
            backgroundColor: 'var(--color-success-bg)',
            border: '1px solid var(--color-success)',
            color: 'var(--color-success)',
            padding: '0.75rem 1rem',
            borderRadius: '6px',
            fontSize: '0.85rem',
            marginBottom: '1.25rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem'
          }}>
            <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Mensaje de Error */}
        {errorMsg && (
          <div style={{
            backgroundColor: 'var(--color-danger-bg)',
            border: '1px solid var(--color-danger)',
            color: 'var(--color-danger)',
            padding: '0.75rem 1rem',
            borderRadius: '6px',
            fontSize: '0.85rem',
            marginBottom: '1.25rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem'
          }}>
            <AlertCircle size={16} style={{ flexShrink: 0 }} />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSaveContact}>
          <div className="form-row-2col" style={{ marginBottom: '1.25rem' }}>
            {/* Correo Electrónico */}
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '0.35rem' }}>
                Correo electrónico *
              </label>
              <input
                type="email"
                className="input-field"
                value={correo}
                onChange={(e) => setCorreo(e.target.value)}
                placeholder="alumno@ejemplo.com"
                required
              />
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                Medio oficial para notificaciones de inscripción y estatus de trámites.
              </div>
            </div>

            {/* Teléfono Móvil */}
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '0.35rem' }}>
                Teléfono móvil *
              </label>
              <input
                type="tel"
                className="input-field"
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                placeholder="55 1234 5678"
                required
              />
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                Número a 10 dígitos para alertas inmediatas.
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="submit"
              disabled={saving}
              className="btn btn-primary"
              style={{
                backgroundColor: 'var(--ipn-guinda)',
                padding: '0.65rem 1.5rem',
                fontWeight: 700,
                fontSize: '0.9rem',
                borderRadius: '6px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.5rem'
              }}
            >
              <Save size={16} />
              <span>{saving ? 'Guardando cambios...' : 'Guardar cambios'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* 6. Tarjeta 3: Seguridad de la Cuenta */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        borderRadius: '10px',
        border: '1px solid var(--border-color)',
        padding: '1.5rem',
        boxShadow: 'var(--shadow-sm)'
      }}>
        <div style={{
          fontSize: '1.05rem',
          fontWeight: 700,
          color: 'var(--header-sub-guinda)',
          marginBottom: '1.25rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem'
        }}>
          <ShieldCheck size={18} />
          <span>Seguridad de la cuenta</span>
        </div>

        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '1rem',
          padding: '1rem',
          backgroundColor: 'var(--bg-alt)',
          borderRadius: '8px',
          border: '1px solid var(--border-color)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div style={{
              width: '38px',
              height: '38px',
              borderRadius: '8px',
              backgroundColor: 'var(--portal-icon-bg)',
              color: 'var(--portal-icon-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0
            }}>
              <KeyRound size={20} />
            </div>
            <div>
              <div style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-main)' }}>
                Contraseña
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                Administra la seguridad de tu cuenta.
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowPasswordModal(true)}
            className="btn btn-secondary btn-sm"
            style={{
              padding: '0.55rem 1rem',
              fontWeight: 600,
              borderRadius: '6px'
            }}
          >
            Cambiar contraseña
          </button>
        </div>
      </div>

      {/* MODAL INFORMATIVO DE SEGURIDAD Y CAMBIO DE CONTRASEÑA */}
      {showPasswordModal && (
        <div
          className="modal-overlay modal-overlay-locked"
          data-testid="password-modal-overlay"
          onClick={() => setShowPasswordModal(false)}
        >
          <div
            className="modal-content responsive-modal-dialog"
            data-testid="password-modal-dialog"
            style={{ maxWidth: '520px' }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="password-modal-title"
          >
            {/* Cabecera */}
            <div className="modal-header auth-modal-header" style={{
              backgroundColor: 'var(--ipn-guinda)',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '1rem 1.25rem'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
                <KeyRound size={18} style={{ flexShrink: 0 }} />
                <h3 id="password-modal-title" style={{ fontSize: '1.1rem', fontWeight: 800, margin: 0, color: '#ffffff' }}>
                  Seguridad de la Cuenta
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPasswordModal(false)}
                className="touch-target"
                style={{
                  background: 'rgba(255,255,255,0.2)',
                  border: 'none',
                  borderRadius: '50%',
                  width: '38px',
                  height: '38px',
                  minWidth: '38px',
                  minHeight: '38px',
                  flexShrink: 0,
                  color: '#ffffff',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
                aria-label="Cerrar modal"
              >
                <X size={18} />
              </button>
            </div>

            {/* Cuerpo */}
            <div className="modal-body" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{
                backgroundColor: 'var(--color-info-bg, rgba(14, 165, 233, 0.1))',
                border: '1px solid var(--color-info, #0284c7)',
                borderRadius: '8px',
                padding: '1rem',
                fontSize: '0.85rem',
                color: 'var(--text-main)',
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.75rem'
              }}>
                <Info size={20} color="var(--color-info, #0284c7)" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div style={{ lineHeight: 1.5 }}>
                  <strong>Aviso de Política de Seguridad Institucional:</strong>
                  <p style={{ margin: '0.35rem 0 0 0', color: 'var(--text-secondary)' }}>
                    Para salvaguardar la identidad y los registros oficiales de calificaciones del alumno, el cambio de contraseña se gestiona centralizadamente mediante el Directorio Activo Institucional y el Sistema SAES del IPN.
                  </p>
                </div>
              </div>

              <div style={{
                backgroundColor: 'var(--bg-alt)',
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '1rem',
                fontSize: '0.825rem',
                color: 'var(--text-secondary)',
                lineHeight: 1.5
              }}>
                <div style={{ fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.25rem' }}>
                  Estado de la funcionalidad:
                </div>
                <div>
                  • El restablecimiento directo con doble factor de autenticación (2FA) y verificación biométrica se encuentra actualmente <strong>en proceso de homologación técnica</strong> para la siguiente versión del módulo SISAE CELEX.
                </div>
                <div style={{ marginTop: '0.4rem' }}>
                  • Para trámites urgentes de recuperación o bloqueo de credenciales, acude a la Unidad de Informática (UDI) de la UPIICSA o a la ventanilla de CELEX con tu identificación oficial vigente.
                </div>
              </div>
            </div>

            {/* Pie */}
            <div className="modal-footer" style={{
              padding: '1rem 1.5rem',
              borderTop: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-alt)',
              display: 'flex',
              justifyContent: 'flex-end'
            }}>
              <button
                onClick={() => setShowPasswordModal(false)}
                className="btn btn-secondary btn-sm"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
