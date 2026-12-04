import React, { useEffect, useState } from 'react';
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
import { authService } from '../../layer2_business/authService';
import {
  careerCatalogService,
  EXTERNAL_ASPIRANT_CAREER_LABEL,
} from '../../layer2_business/careerCatalogService';
import {
  AUTH_PORTAL_CONTEXTS,
  getAuthPortalConfig,
  type AuthPortalContext
} from '../../layer2_business/portalAuthContext';
import type { CareerUPIICSA, TurnoType, TipoAspirante } from '../../types';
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

  // Form State Login
  const [loginId, setLoginId] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showRecoveryNotice, setShowRecoveryNotice] = useState(false);

  const [careerCatalogVersion, setCareerCatalogVersion] = useState(0);
  const activeInternalCareers = React.useMemo(() => {
    void careerCatalogVersion;
    return careerCatalogService.getActiveInternalCareers().map((c) => c.nombre);
  }, [careerCatalogVersion]);

  useEffect(() => {
    return careerCatalogService.subscribe(() => {
      setCareerCatalogVersion((v) => v + 1);
    });
  }, []);

  // Form State Register (exclusivo del contexto alumno)
  const [regTipo, setRegTipo] = useState<TipoAspirante>('INTERNO_IPN');
  const [regBoleta, setRegBoleta] = useState('');
  const [regRfc, setRegRfc] = useState('');
  const [regNombre, setRegNombre] = useState('');
  const [regCorreo, setRegCorreo] = useState('');
  const [regTelefono, setRegTelefono] = useState('');
  const [regCarrera, setRegCarrera] = useState<CareerUPIICSA>(
    () => careerCatalogService.getActiveInternalCareers()[0]?.nombre || 'Licenciatura en Ciencias de la Informática'
  );

  // Asegurar que la carrera seleccionada en Alumno IPN pertenezca siempre a las carreras activas
  useEffect(() => {
    if (regTipo === 'INTERNO_IPN' && activeInternalCareers.length > 0 && !activeInternalCareers.includes(regCarrera)) {
      setRegCarrera(activeInternalCareers[0]);
    }
  }, [regTipo, activeInternalCareers, regCarrera]);
  const [regSemestre] = useState(1);
  const [regTurno] = useState<TurnoType>('Matutino');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');

  // Sincronizar contexto de portal cada vez que se abre o cambia la entrada
  useEffect(() => {
    if (isOpen) {
      setSelectedPortal(initialPortalContext ?? null);
      setTab('LOGIN');
      setErrorMessage(null);
      setShowRecoveryNotice(false);
      setLoginPassword('');
      setRegPassword('');
      setRegConfirmPassword('');
    }
  }, [isOpen, initialPortalContext]);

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
    setShowRecoveryNotice(false);
    setTab('LOGIN');
    onClose();
  };

  const handleSelectPortal = (portal: AuthPortalContext) => {
    clearPasswords();
    setLoginId('');
    setErrorMessage(null);
    setShowRecoveryNotice(false);
    setTab('LOGIN');
    setSelectedPortal(portal);
  };

  const handleReturnToSelector = () => {
    clearPasswords();
    setErrorMessage(null);
    setShowRecoveryNotice(false);
    setTab('LOGIN');
    setSelectedPortal(null);
  };

  const handleLoginSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setShowRecoveryNotice(false);

    if (!selectedPortal) {
      setErrorMessage('Selecciona primero el portal al que deseas ingresar.');
      return;
    }

    if (!loginId.trim() || !loginPassword.trim()) {
      setErrorMessage('Ingresa tu identificador y contraseña.');
      return;
    }

    const result = authService.login(loginId, loginPassword, {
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
  };

  const handleRegisterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!canShowPublicRegister) {
      setErrorMessage('El registro público está disponible únicamente desde el Portal del alumno.');
      return;
    }

    if (regPassword !== regConfirmPassword) {
      setErrorMessage('La confirmación de contraseña no coincide.');
      return;
    }

    const result = authService.registerStudent({
      tipoAspirante: regTipo,
      boleta: regBoleta,
      rfc: regRfc.trim().toUpperCase(),
      nombreCompleto: regNombre,
      correo: regCorreo,
      telefono: regTelefono,
      carrera: regCarrera,
      semestre: regSemestre,
      turno: regTurno,
      password: regPassword,
      confirmPassword: regConfirmPassword
    });

    if (result.success) {
      clearPasswords();
      onSuccess();
      onClose();
    } else {
      setErrorMessage(result.message);
    }
  };

  return (
    <div className="modal-overlay" onClick={handleSafeClose}>
      <div
        className="modal-content"
        style={{ maxWidth: selectedPortal ? '540px' : '620px' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Encabezado contextual con Logos Institucionales */}
        <div
          className="modal-header auth-modal-header"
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
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.35rem',
                backgroundColor: '#ffffff',
                padding: '3px 6px',
                borderRadius: '6px',
                flexShrink: 0
              }}
            >
              <img src={logoIpn} alt="IPN" style={{ height: '28px', width: 'auto', objectFit: 'contain' }} />
              <div style={{ width: '1px', height: '16px', backgroundColor: '#e2e8f0' }} />
              <img src={logoUpiicsa} alt="UPIICSA" style={{ height: '28px', width: 'auto', objectFit: 'contain' }} />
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
                className="auth-modal-title"
                style={{
                  fontSize: 'clamp(1.05rem, 2.5vw, 1.25rem)',
                  fontWeight: 800,
                  marginTop: '2px',
                  lineHeight: 1.2,
                  color: '#FFFFFF'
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
            aria-label="Cerrar modal de autenticación"
            style={{
              borderRadius: '50%',
              width: '40px',
              height: '40px',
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
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              borderBottom: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-alt)'
            }}
          >
            <button
              type="button"
              onClick={() => {
                setTab('LOGIN');
                setErrorMessage(null);
              }}
              style={{
                padding: '0.85rem',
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
                padding: '0.85rem',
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

        {/* Mensaje de Error */}
        {errorMessage && (
          <div
            role="alert"
            style={{
              margin: '1rem 1.5rem 0',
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

        <div className="modal-body" style={{ padding: '1.5rem' }}>
          {/* PASO 0: SELECTOR DE LOS 4 PORTALES (Botón general Iniciar sesión) */}
          {!portalConfig && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                Selecciona el portal correspondiente a tu perfil institucional para continuar con el inicio de sesión.
              </p>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
                  gap: '0.85rem'
                }}
              >
                {AUTH_PORTAL_CONTEXTS.map((portalId) => {
                  const cfg = getAuthPortalConfig(portalId);
                  const Icon = PORTAL_ICONS[portalId];
                  return (
                    <button
                      key={portalId}
                      type="button"
                      onClick={() => handleSelectPortal(portalId)}
                      style={{
                        textAlign: 'left',
                        padding: '1rem',
                        borderRadius: '10px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-alt)',
                        color: 'var(--text-main)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.55rem',
                        transition: 'border-color var(--transition-fast), transform var(--transition-fast)'
                      }}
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
                  {portalConfig.identifierLabel}
                </label>
                <input
                  id="auth-login-identifier"
                  type={portalConfig.identifierInputType}
                  className="input-field"
                  placeholder={portalConfig.identifierPlaceholder}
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
                  En este entorno demostrativo local no existe envío automático de correos de recuperación. Solicita el restablecimiento controlado al administrador del sistema en <strong>Gestión de usuarios</strong> o mediante el procedimiento local del responsable.
                </div>
              )}

              <button type="submit" className="btn btn-primary btn-block btn-lg" style={{ marginTop: '0.35rem', fontWeight: 700 }}>
                <LogIn size={18} />
                <span>{portalConfig.submitLabel}</span>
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
                    setRegCarrera(activeInternalCareers[0] || 'Licenciatura en Ciencias de la Informática');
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

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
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
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Carrera en UPIICSA *
                  </label>
                  <select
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
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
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

              <button type="submit" className="btn btn-primary btn-block btn-lg" style={{ marginTop: '0.5rem' }}>
                <UserPlus size={18} />
                <span>Registrarme en SISAE CELEX</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
