import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  LogIn,
  UserPlus,
  AlertCircle,
  ArrowLeft,
  GraduationCap,
  BookOpen,
  ShieldCheck,
  ClipboardList,
  ChevronRight
} from 'lucide-react';
import { authSessionCoordinator } from '../../layer2_business/auth/authSessionCoordinator';
import { isSupabaseAuthMode } from '../../layer2_business/authModeConfig';
import {
  careerCatalogService,
  EXTERNAL_ASPIRANT_CAREER_LABEL,
} from '../../layer2_business/careerCatalogService';
import { remoteCatalogService } from '../../layer2_business/remoteCatalogService';
import {
  getAvailableSemestersForCareer,
  GRADUATE_SEMESTER_OPTION_VALUE,
  SCHOOL_TURNOS_IPN,
  TURNO_NO_APLICA,
  validateStudentAcademicRegistration,
  type StudentSemesterSelectionValue,
} from '../../layer2_business/studentAcademicProfileRules';
import {
  AUTH_PORTAL_CONTEXTS,
  getAuthPortalConfig,
  type AuthPortalContext
} from '../../layer2_business/portalAuthContext';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import type { AcademicCareer, CareerUPIICSA, TurnoType, TipoAspirante } from '../../types';
import logoIpn from '../../assets/logo_ipn.png';
import logoUpiicsa from '../../assets/logo_upiicsa.jpg';

interface AuthModalProps {
  isOpen: boolean;
  initialPortalContext?: AuthPortalContext | null;
  onClose: () => void;
  onSuccess: () => void;
}

const PORTAL_ICONS: Record<AuthPortalContext, React.ComponentType<{ size?: number; strokeWidth?: number }>> = {
  alumno: GraduationCap,
  docente: BookOpen,
  coordinacion: ShieldCheck,
  administrativo: ClipboardList
};

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  initialPortalContext = null,
  onClose,
  onSuccess
}) => {
  const [selectedPortal, setSelectedPortal] = useState<AuthPortalContext | null>(initialPortalContext);
  const [tab, setTab] = useState<'LOGIN' | 'REGISTER'>('LOGIN');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [awaitingEmailConfirmation, setAwaitingEmailConfirmation] = useState(false);
  const modalBodyRef = useRef<HTMLDivElement | null>(null);
  const isRemoteAuth = isSupabaseAuthMode();

  useBodyScrollLock(isOpen);

  // Form State Login
  const [loginId, setLoginId] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showRecoveryNotice, setShowRecoveryNotice] = useState(false);

  const [careerCatalogVersion, setCareerCatalogVersion] = useState(0);
  const [remoteActiveCareers, setRemoteActiveCareers] = useState<AcademicCareer[]>([]);
  const [remoteCareersLoading, setRemoteCareersLoading] = useState(false);
  const [remoteCareersError, setRemoteCareersError] = useState<string | null>(null);

  const loadRemoteActiveCareers = React.useCallback(async () => {
    if (!isRemoteAuth) return;
    setRemoteCareersLoading(true);
    setRemoteCareersError(null);
    const res = await remoteCatalogService.listPublicActiveCareers();
    if (!res.ok) {
      setRemoteActiveCareers([]);
      setRemoteCareersError(res.error);
      setRemoteCareersLoading(false);
      return;
    }
    setRemoteActiveCareers(res.data);
    setRemoteCareersLoading(false);
  }, [isRemoteAuth]);

  const activeInternalCareerObjects = React.useMemo(() => {
    if (isRemoteAuth) {
      return remoteActiveCareers;
    }
    void careerCatalogVersion;
    return careerCatalogService.getActiveInternalCareers();
  }, [isRemoteAuth, remoteActiveCareers, careerCatalogVersion]);
  const activeInternalCareers = React.useMemo(
    () => activeInternalCareerObjects.map((c) => c.nombre),
    [activeInternalCareerObjects]
  );

  useEffect(() => {
    if (isRemoteAuth) {
      return remoteCatalogService.subscribeCatalogChanges(() => {
        void loadRemoteActiveCareers();
      });
    }
    return careerCatalogService.subscribe(() => {
      setCareerCatalogVersion((v) => v + 1);
    });
  }, [isRemoteAuth, loadRemoteActiveCareers]);

  useEffect(() => {
    if (isOpen && isRemoteAuth) {
      void loadRemoteActiveCareers();
    }
  }, [isOpen, isRemoteAuth, loadRemoteActiveCareers]);

  // Form State Register (exclusivo del contexto alumno)
  const [regTipo, setRegTipo] = useState<TipoAspirante>('INTERNO_IPN');
  const [regBoleta, setRegBoleta] = useState('');
  const [regRfc, setRegRfc] = useState('');
  const [regNombre, setRegNombre] = useState('');
  const [regCorreo, setRegCorreo] = useState('');
  const [regTelefono, setRegTelefono] = useState('');
  const [regCarrera, setRegCarrera] = useState<CareerUPIICSA>(() =>
    isRemoteAuth
      ? ''
      : careerCatalogService.getActiveInternalCareers()[0]?.nombre || 'Licenciatura en Ciencias de la Informática'
  );

  // Asegurar que la carrera seleccionada en Alumno IPN pertenezca siempre a las carreras activas
  useEffect(() => {
    if (regTipo !== 'INTERNO_IPN') return;
    if (activeInternalCareers.length > 0 && !activeInternalCareers.includes(regCarrera)) {
      setRegCarrera(activeInternalCareers[0]);
    } else if (isRemoteAuth && activeInternalCareers.length === 0 && regCarrera !== '') {
      setRegCarrera('');
    }
  }, [regTipo, activeInternalCareers, regCarrera, isRemoteAuth]);
  const selectedCareerObj = React.useMemo(
    () => activeInternalCareerObjects.find((c) => c.nombre === regCarrera) ?? null,
    [activeInternalCareerObjects, regCarrera]
  );
  const availableSemesters = React.useMemo(
    () => getAvailableSemestersForCareer(selectedCareerObj),
    [selectedCareerObj]
  );
  // Sin valores preseleccionados silenciosos (INC-P1.3B-005)
  const [regSemestreOption, setRegSemestreOption] = useState<StudentSemesterSelectionValue>('');
  const [regTurno, setRegTurno] = useState<TurnoType | ''>('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');

  // Si cambia la carrera y el semestre elegido excede el rango disponible, limpiar selección
  useEffect(() => {
    if (
      regSemestreOption !== '' &&
      regSemestreOption !== GRADUATE_SEMESTER_OPTION_VALUE
    ) {
      const parsed = Number.parseInt(regSemestreOption, 10);
      if (!availableSemesters.includes(parsed)) {
        setRegSemestreOption('');
      }
    }
  }, [availableSemesters, regSemestreOption]);

  // Sincronizar contexto de portal cada vez que se abre o cambia la entrada
  useEffect(() => {
    if (isOpen) {
      setSelectedPortal(initialPortalContext ?? null);
      setTab('LOGIN');
      setErrorMessage(null);
      setInfoMessage(null);
      setIsSubmitting(false);
      setAwaitingEmailConfirmation(false);
      setShowRecoveryNotice(false);
      setLoginPassword('');
      setRegPassword('');
      setRegConfirmPassword('');
      setRegSemestreOption('');
      setRegTurno('');
    }
  }, [isOpen, initialPortalContext]);

  // Restablecer desplazamiento interno al cambiar de portal o pestaña
  useEffect(() => {
    if (isOpen && modalBodyRef.current) {
      modalBodyRef.current.scrollTop = 0;
    }
  }, [isOpen, selectedPortal, tab]);

  // Permitir cierre accesible con tecla Escape
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLoginPassword('');
        setRegPassword('');
        setRegConfirmPassword('');
        setErrorMessage(null);
        setShowRecoveryNotice(false);
        setTab('LOGIN');
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const portalConfig = selectedPortal ? getAuthPortalConfig(selectedPortal) : null;
  const canShowPublicRegister = Boolean(portalConfig?.allowPublicRegistration);
  const activeTab: 'LOGIN' | 'REGISTER' = canShowPublicRegister ? tab : 'LOGIN';

  const clearPasswords = () => {
    setLoginPassword('');
    setRegPassword('');
    setRegConfirmPassword('');
  };

  const handleSafeClose = () => {
    clearPasswords();
    setErrorMessage(null);
    setInfoMessage(null);
    setIsSubmitting(false);
    setAwaitingEmailConfirmation(false);
    setShowRecoveryNotice(false);
    setTab('LOGIN');
    onClose();
  };

  const handleSelectPortal = (portal: AuthPortalContext) => {
    clearPasswords();
    setLoginId('');
    setErrorMessage(null);
    setInfoMessage(null);
    setAwaitingEmailConfirmation(false);
    setShowRecoveryNotice(false);
    setTab('LOGIN');
    setSelectedPortal(portal);
  };

  const handleReturnToSelector = () => {
    clearPasswords();
    setErrorMessage(null);
    setInfoMessage(null);
    setAwaitingEmailConfirmation(false);
    setShowRecoveryNotice(false);
    setTab('LOGIN');
    setSelectedPortal(null);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);
    setInfoMessage(null);
    setShowRecoveryNotice(false);

    if (!selectedPortal) {
      setErrorMessage('Selecciona primero el portal al que deseas ingresar.');
      return;
    }

    if (!loginId.trim() || !loginPassword.trim()) {
      setErrorMessage('Ingresa tu identificador y contraseña.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await authSessionCoordinator.login(loginId, loginPassword, {
        portalContext: selectedPortal
      });
      if (result.success) {
        clearPasswords();
        setLoginId('');
        onSuccess();
        onClose();
      } else {
        setLoginPassword('');
        setErrorMessage(result.message);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const buildRegisterPayload = () => {
    if (regTipo === 'EXTERNO') {
      return {
        tipoAspirante: regTipo,
        boleta: '',
        rfc: regRfc.trim().toUpperCase(),
        nombreCompleto: regNombre,
        correo: regCorreo,
        telefono: regTelefono,
        carrera: EXTERNAL_ASPIRANT_CAREER_LABEL as CareerUPIICSA,
        semestre: null,
        turno: TURNO_NO_APLICA,
        esEgresado: false,
        password: regPassword,
        confirmPassword: regConfirmPassword,
      };
    }

    const isGraduate = regSemestreOption === GRADUATE_SEMESTER_OPTION_VALUE;
    const parsedSemester =
      !isGraduate && regSemestreOption !== '' ? Number.parseInt(regSemestreOption, 10) : null;

    return {
      tipoAspirante: regTipo,
      boleta: regBoleta,
      rfc: regRfc.trim().toUpperCase(),
      nombreCompleto: regNombre,
      correo: regCorreo,
      telefono: regTelefono,
      carrera: regCarrera,
      semestre: isGraduate ? null : Number.isInteger(parsedSemester) ? parsedSemester : null,
      turno: isGraduate ? TURNO_NO_APLICA : regTurno,
      esEgresado: isGraduate,
      password: regPassword,
      confirmPassword: regConfirmPassword,
    };
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);
    setInfoMessage(null);

    if (!canShowPublicRegister) {
      setErrorMessage('El registro público está disponible únicamente desde el Portal del alumno.');
      return;
    }

    if (regTipo === 'INTERNO_IPN' && isRemoteAuth) {
      if (remoteCareersLoading) {
        setErrorMessage('Espera a que finalice la carga del catálogo de carreras activas desde Supabase.');
        return;
      }
      if (remoteCareersError || activeInternalCareers.length === 0 || !activeInternalCareers.includes(regCarrera)) {
        setErrorMessage(
          remoteCareersError ||
            'No hay carreras activas disponibles en Supabase para completar el registro de Alumno IPN.'
        );
        return;
      }
    }

    const payload = buildRegisterPayload();
    const academicCheck = validateStudentAcademicRegistration({
      tipoAspirante: payload.tipoAspirante,
      semestre: payload.semestre,
      esEgresado: payload.esEgresado,
      turno: payload.turno,
      maxSemesters: availableSemesters[availableSemesters.length - 1],
    });
    if (!academicCheck.ok) {
      setErrorMessage(academicCheck.error);
      return;
    }

    if (regPassword !== regConfirmPassword) {
      setErrorMessage('La confirmación de contraseña no coincide.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await authSessionCoordinator.registerStudent(payload);

      if (result.success) {
        clearPasswords();
        setAwaitingEmailConfirmation(false);
        onSuccess();
        onClose();
      } else if (result.pendingEmailVerification) {
        setAwaitingEmailConfirmation(true);
        setInfoMessage(result.message);
      } else {
        setErrorMessage(result.message);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCompleteConfirmedStudentProfile = async () => {
    if (isSubmitting) return;
    setErrorMessage(null);
    setInfoMessage(null);
    setIsSubmitting(true);
    try {
      const result = await authSessionCoordinator.completeStudentRegistrationAfterEmailConfirm(
        buildRegisterPayload()
      );
      if (result.success) {
        clearPasswords();
        setAwaitingEmailConfirmation(false);
        onSuccess();
        onClose();
      } else if (result.pendingEmailVerification) {
        setInfoMessage(result.message);
      } else {
        setErrorMessage(result.message);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="modal-overlay modal-overlay-locked"
      data-testid="auth-modal-overlay"
      onClick={handleSafeClose}
    >
      <div
        className="modal-content responsive-modal-dialog auth-modal-dialog"
        data-testid="auth-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        style={{ maxWidth: selectedPortal ? '540px' : '620px' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Encabezado contextual con Logos Institucionales (siempre visible y accesible) */}
        <div
          className="modal-header auth-modal-header"
          data-testid="auth-modal-header"
          style={{
            backgroundColor: 'var(--ipn-guinda)',
            color: '#ffffff',
            padding: '1rem 1.25rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
            borderBottom: '1px solid var(--ipn-guinda-dark)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
            <div className="auth-modal-logos">
              <img src={logoIpn} alt="IPN" />
              <div style={{ width: '1px', height: '16px', backgroundColor: '#e2e8f0' }} />
              <img src={logoUpiicsa} alt="UPIICSA" />
            </div>
            <div style={{ minWidth: 0 }}>
              <span
                style={{
                  fontSize: '0.7rem',
                  color: '#fed7aa',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                  display: 'block'
                }}
              >
                SISAE · MÓDULO CELEX
              </span>
              <h3
                id="auth-modal-title"
                className="auth-modal-title"
                style={{
                  fontSize: 'clamp(1rem, 2.5vw, 1.25rem)',
                  fontWeight: 800,
                  marginTop: '2px',
                  lineHeight: 1.2,
                  color: '#FFFFFF',
                  overflowWrap: 'anywhere'
                }}
              >
                {portalConfig ? portalConfig.title : 'Seleccionar portal de acceso'}
              </h3>
              {portalConfig && (
                <div style={{ fontSize: '0.75rem', color: 'rgba(255,255,255,0.88)', marginTop: '2px' }}>
                  {portalConfig.subtitle}
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={handleSafeClose}
            className="btn btn-secondary btn-sm"
            data-testid="auth-modal-close"
            aria-label="Cerrar modal de autenticación"
            style={{
              borderRadius: '50%',
              width: '40px',
              height: '40px',
              minWidth: '40px',
              minHeight: '40px',
              color: '#ffffff',
              backgroundColor: 'rgba(255,255,255,0.2)',
              border: 'none',
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Pestañas: ÚNICAMENTE visibles en el contexto del Portal del alumno */}
        {portalConfig && canShowPublicRegister && (
          <div className="auth-modal-tabs">
            <button
              type="button"
              onClick={() => {
                setTab('LOGIN');
                setErrorMessage(null);
              }}
              style={{
                padding: '0.85rem 0.6rem',
                fontWeight: 700,
                fontSize: '0.9rem',
                border: 'none',
                cursor: 'pointer',
                backgroundColor: activeTab === 'LOGIN' ? 'var(--bg-card)' : 'transparent',
                color: activeTab === 'LOGIN' ? 'var(--nav-active-color)' : 'var(--text-secondary)',
                borderBottom: activeTab === 'LOGIN' ? '3px solid var(--nav-active-color)' : 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.5rem'
              }}
            >
              <LogIn size={16} />
              <span>Iniciar sesión</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setTab('REGISTER');
                setErrorMessage(null);
              }}
              style={{
                padding: '0.85rem 0.6rem',
                fontWeight: 700,
                fontSize: '0.9rem',
                border: 'none',
                cursor: 'pointer',
                backgroundColor: activeTab === 'REGISTER' ? 'var(--bg-card)' : 'transparent',
                color: activeTab === 'REGISTER' ? 'var(--nav-active-color)' : 'var(--text-secondary)',
                borderBottom: activeTab === 'REGISTER' ? '3px solid var(--nav-active-color)' : 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.5rem'
              }}
            >
              <UserPlus size={16} />
              <span>Registro nuevo</span>
            </button>
          </div>
        )}

        <div ref={modalBodyRef} className="modal-body" data-testid="auth-modal-body" style={{ padding: '1.5rem' }}>
          {/* Mensaje de Error dentro del área desplazable para no comprimir el viewport móvil */}
          {errorMessage && (
            <div
              role="alert"
              style={{
                marginBottom: '1rem',
                padding: '0.75rem 1rem',
                backgroundColor: 'var(--color-danger-bg)',
                border: '1px solid var(--color-danger)',
                borderRadius: 'var(--radius-md)',
                color: 'var(--color-danger)',
                fontSize: '0.875rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem'
              }}
            >
              <AlertCircle size={18} style={{ flexShrink: 0 }} />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* PASO 0: SELECTOR DE LOS 4 PORTALES (Botón general Iniciar sesión) */}
          {!portalConfig && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                Selecciona el portal correspondiente a tu perfil institucional para continuar con el inicio de sesión.
              </p>

              <div className="auth-portal-grid" data-testid="auth-portal-grid">
                {AUTH_PORTAL_CONTEXTS.map((portalId) => {
                  const cfg = getAuthPortalConfig(portalId);
                  const Icon = PORTAL_ICONS[portalId];
                  return (
                    <button
                      key={portalId}
                      type="button"
                      className="auth-portal-card"
                      data-testid={`auth-portal-option-${portalId}`}
                      onClick={() => handleSelectPortal(portalId)}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                        <span
                          style={{
                            color: 'var(--portal-icon-color)',
                            backgroundColor: 'var(--portal-icon-bg)',
                            padding: '0.5rem',
                            borderRadius: '8px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}
                        >
                          <Icon size={20} strokeWidth={2} />
                        </span>
                        <ChevronRight size={16} color="var(--text-muted)" />
                      </div>
                      <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--header-title-color)' }}>
                        {cfg.title}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                        {cfg.selectorDescription}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* FORMULARIO DE INICIO DE SESIÓN CONTEXTUAL */}
          {portalConfig && activeTab === 'LOGIN' && (
            <form onSubmit={handleLoginSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <button
                  type="button"
                  onClick={handleReturnToSelector}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    color: 'var(--nav-active-color)',
                    fontSize: '0.8rem',
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.3rem'
                  }}
                >
                  <ArrowLeft size={14} />
                  <span>Cambiar portal</span>
                </button>
              </div>

              <div>
                <label
                  htmlFor="auth-login-identifier"
                  style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}
                >
                  {isRemoteAuth ? 'Correo electrónico registrado *' : portalConfig.identifierLabel}
                </label>
                <input
                  id="auth-login-identifier"
                  type={isRemoteAuth ? 'email' : portalConfig.identifierInputType}
                  className="input-field"
                  placeholder={isRemoteAuth ? 'usuario@ipn.mx' : portalConfig.identifierPlaceholder}
                  autoComplete="username"
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  required
                />
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                  <label htmlFor="auth-login-password" style={{ fontSize: '0.85rem', fontWeight: 600 }}>
                    Contraseña *
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowRecoveryNotice((v) => !v)}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--nav-active-color)',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      padding: 0
                    }}
                  >
                    ¿Problemas con tu contraseña?
                  </button>
                </div>
                <input
                  id="auth-login-password"
                  type="password"
                  className="input-field"
                  placeholder="Ingresa tu contraseña"
                  autoComplete="current-password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  required
                />
              </div>

              {showRecoveryNotice && (
                <div
                  role="status"
                  style={{
                    padding: '0.75rem 0.9rem',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    fontSize: '0.78rem',
                    color: 'var(--text-secondary)',
                    lineHeight: 1.45
                  }}
                >
                  {isRemoteAuth
                    ? 'Si olvidaste tu contraseña o tu cuenta aún no está vinculada, solicita soporte al administrador CELEX o completa la verificación enviada a tu correo registrado.'
                    : 'En este entorno demostrativo local no existe envío automático de correos de recuperación. Solicita el restablecimiento controlado al administrador del sistema en Gestión de usuarios o mediante el procedimiento local del responsable.'}
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="btn btn-primary btn-block btn-lg"
                style={{ marginTop: '0.35rem', fontWeight: 700 }}
              >
                <LogIn size={18} />
                <span>{isSubmitting ? 'Verificando acceso...' : portalConfig.submitLabel}</span>
              </button>

              <div
                style={{
                  textAlign: 'center',
                  fontSize: '0.78rem',
                  color: 'var(--text-muted)',
                  marginTop: '0.2rem'
                }}
              >
                Al ingresar, aceptas el tratamiento de tus datos conforme al{' '}
                <span style={{ color: 'var(--nav-active-color)', fontWeight: 700 }}>
                  Aviso de Privacidad Integral del IPN
                </span>
                .
              </div>
            </form>
          )}

          {/* REGISTRO NUEVO: EXCLUSIVAMENTE PARA EL PORTAL DEL ALUMNO */}
          {portalConfig && canShowPublicRegister && activeTab === 'REGISTER' && (
            <form onSubmit={handleRegisterSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => {
                    setRegTipo('INTERNO_IPN');
                    setRegCarrera(
                      activeInternalCareers[0] ||
                        (isRemoteAuth ? '' : 'Licenciatura en Ciencias de la Informática')
                    );
                    setRegSemestreOption('');
                    setRegTurno('');
                  }}
                  className={`btn btn-sm ${regTipo === 'INTERNO_IPN' ? 'btn-primary' : 'btn-secondary'}`}
                >
                  Alumno IPN
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRegTipo('EXTERNO');
                    setRegCarrera(EXTERNAL_ASPIRANT_CAREER_LABEL);
                    setRegSemestreOption('');
                    setRegTurno('');
                  }}
                  className={`btn btn-sm ${regTipo === 'EXTERNO' ? 'btn-primary' : 'btn-secondary'}`}
                >
                  Aspirante Externo
                </button>
              </div>

              {regTipo === 'INTERNO_IPN' && (
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Boleta IPN (10 dígitos numéricos) *
                  </label>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="2023600123"
                    maxLength={10}
                    value={regBoleta}
                    onChange={(e) => setRegBoleta(e.target.value.replace(/\D/g, ''))}
                    required
                  />
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  Registro Federal de Contribuyentes (RFC) *
                </label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="Ej. HERA030415XX8"
                  maxLength={13}
                  value={regRfc}
                  onChange={(e) => setRegRfc(e.target.value.toUpperCase())}
                  required
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  Nombre Completo *
                </label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="Nombre y Apellidos"
                  value={regNombre}
                  onChange={(e) => setRegNombre(e.target.value)}
                  required
                />
              </div>

              <div className="auth-form-grid-2">
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Correo Electrónico *
                  </label>
                  <input
                    type="email"
                    className="input-field"
                    placeholder="correo@ipn.mx"
                    value={regCorreo}
                    onChange={(e) => setRegCorreo(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Teléfono Móvil *
                  </label>
                  <input
                    type="tel"
                    className="input-field"
                    placeholder="55 1234 5678"
                    value={regTelefono}
                    onChange={(e) => setRegTelefono(e.target.value)}
                    required
                  />
                </div>
              </div>

              {regTipo === 'INTERNO_IPN' && (
                <>
                  <div>
                    <label
                      htmlFor="reg-ipn-carrera"
                      style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}
                    >
                      Carrera en UPIICSA *
                    </label>
                    {isRemoteAuth && remoteCareersLoading ? (
                      <div
                        role="status"
                        data-testid="reg-ipn-careers-loading"
                        className="input-field"
                        style={{ color: 'var(--text-secondary)', fontSize: '0.84rem' }}
                      >
                        Cargando carreras activas desde Supabase...
                      </div>
                    ) : isRemoteAuth && remoteCareersError ? (
                      <div
                        role="alert"
                        data-testid="reg-ipn-careers-error"
                        style={{
                          padding: '0.6rem 0.75rem',
                          borderRadius: 'var(--radius-md)',
                          border: '1px solid var(--color-danger)',
                          backgroundColor: 'var(--bg-alt)',
                          fontSize: '0.8rem',
                          color: 'var(--text-main)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '0.5rem',
                          flexWrap: 'wrap',
                        }}
                      >
                        <span>{remoteCareersError}</span>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void loadRemoteActiveCareers()}
                        >
                          Reintentar
                        </button>
                      </div>
                    ) : isRemoteAuth && activeInternalCareers.length === 0 ? (
                      <div
                        role="status"
                        data-testid="reg-ipn-careers-empty"
                        style={{
                          padding: '0.6rem 0.75rem',
                          borderRadius: 'var(--radius-md)',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-alt)',
                          fontSize: '0.8rem',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        No hay carreras activas registradas actualmente en el catálogo institucional.
                      </div>
                    ) : (
                      <select
                        id="reg-ipn-carrera"
                        className="input-field"
                        value={regCarrera}
                        onChange={(e) => setRegCarrera(e.target.value as CareerUPIICSA)}
                        required
                      >
                        {activeInternalCareers.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="auth-form-grid-2">
                    <div>
                      <label
                        htmlFor="reg-ipn-semestre"
                        style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}
                      >
                        Semestre / Situación *
                      </label>
                      <select
                        id="reg-ipn-semestre"
                        data-testid="reg-ipn-semestre"
                        className="input-field"
                        value={regSemestreOption}
                        onChange={(e) => {
                          const nextVal = e.target.value as StudentSemesterSelectionValue;
                          setRegSemestreOption(nextVal);
                          if (nextVal === GRADUATE_SEMESTER_OPTION_VALUE) {
                            setRegTurno(TURNO_NO_APLICA);
                          } else if (regTurno === TURNO_NO_APLICA) {
                            setRegTurno('');
                          }
                        }}
                        required
                      >
                        <option value="">Selecciona tu semestre…</option>
                        {availableSemesters.map((sem) => (
                          <option key={sem} value={String(sem)}>
                            {sem}° semestre
                          </option>
                        ))}
                        <option value={GRADUATE_SEMESTER_OPTION_VALUE}>Egresado</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="reg-ipn-turno"
                        style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}
                      >
                        Turno escolar *
                      </label>
                      {regSemestreOption === GRADUATE_SEMESTER_OPTION_VALUE ? (
                        <input
                          id="reg-ipn-turno"
                          data-testid="reg-ipn-turno"
                          type="text"
                          className="input-field"
                          value={TURNO_NO_APLICA}
                          readOnly
                          disabled
                          style={{ backgroundColor: 'var(--bg-alt)', opacity: 0.9, cursor: 'not-allowed' }}
                        />
                      ) : (
                        <select
                          id="reg-ipn-turno"
                          data-testid="reg-ipn-turno"
                          className="input-field"
                          value={regTurno}
                          onChange={(e) => setRegTurno(e.target.value as TurnoType | '')}
                          required
                        >
                          <option value="">Selecciona tu turno…</option>
                          {SCHOOL_TURNOS_IPN.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                </>
              )}

              <div className="auth-form-grid-2">
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Crear Contraseña *
                  </label>
                  <input
                    type="password"
                    className="input-field"
                    placeholder="Mínimo 8 caracteres"
                    autoComplete="new-password"
                    minLength={8}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Confirmar Contraseña *
                  </label>
                  <input
                    type="password"
                    className="input-field"
                    placeholder="Repite tu contraseña"
                    autoComplete="new-password"
                    minLength={8}
                    value={regConfirmPassword}
                    onChange={(e) => setRegConfirmPassword(e.target.value)}
                    required
                  />
                </div>
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '-0.35rem' }}>
                El autorregistro asigna únicamente el perfil de Alumno ({regTipo === 'INTERNO_IPN' ? 'Comunidad IPN' : 'Público Externo'}). Usa una contraseña individual de al menos 8 caracteres.
              </div>

              {infoMessage && (
                <div
                  role="status"
                  style={{
                    padding: '0.85rem 1rem',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--nav-active-color)',
                    fontSize: '0.82rem',
                    color: 'var(--text-primary)',
                    lineHeight: 1.45
                  }}
                >
                  {infoMessage}
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="btn btn-primary btn-block btn-lg"
                style={{ marginTop: '0.5rem' }}
              >
                <UserPlus size={18} />
                <span>{isSubmitting ? 'Procesando registro...' : 'Registrarme en SISAE CELEX'}</span>
              </button>

              {isRemoteAuth && awaitingEmailConfirmation && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleCompleteConfirmedStudentProfile}
                  className="btn btn-secondary btn-block"
                  style={{ fontWeight: 700 }}
                >
                  <span>Ya confirmé mi correo, completar expediente</span>
                </button>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
